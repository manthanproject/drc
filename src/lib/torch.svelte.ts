// Phone torch (flash light) for DRC's in-app cameras: barcode scanner, claim photos, unboxing video.
// Android Chrome and iPhone Safari 17.4+ switch the light with applyConstraints({ advanced: [{ torch }] }).
// The browser says a camera has a flash in getCapabilities().torch; some phones say it late, and some put the flash
// on a back camera that is not the default one, so the Torch button can look for it and remember it on that phone.

const KEY = 'drc.torchCam'; // deviceId of the back camera with the flash, when it is not the phone's default one
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
const saved = {
	get: () => {
		try {
			return localStorage.getItem(KEY);
		} catch {
			return null;
		}
	},
	set: (id: string) => {
		try {
			localStorage.setItem(KEY, id);
		} catch {
			/* private mode: just not remembered */
		}
	}
};

/** Does this stream's camera say it has a flash? */
export const hasTorch = (s: MediaStream | null | undefined) => !!((s?.getVideoTracks()[0]?.getCapabilities?.() ?? {}) as { torch?: boolean }).torch;
const liveVideo = (s: MediaStream | null | undefined) => !!s?.getVideoTracks().some((t) => t.readyState === 'live');
const camId = (s: MediaStream | null | undefined) => s?.getVideoTracks()[0]?.getSettings?.().deviceId;

/** Video constraints for the back camera: the remembered flash camera first, if this phone has one saved. */
export function backCamera(size: MediaTrackConstraints): MediaTrackConstraints {
	const id = saved.get();
	return { ...(id ? { deviceId: { ideal: id } } : {}), facingMode: { ideal: 'environment' }, ...size };
}

/** What the torch needs from the camera screen that owns the stream. */
export type TorchHost = {
	stream: () => MediaStream | null;
	/** Put a new stream in place (new back camera; any audio track is carried over). */
	swap: (s: MediaStream) => Promise<void>;
	/** The camera screen is still open. */
	live: () => boolean;
	/** The camera could not be reopened after looking for the flash. */
	lost: () => void;
	size: MediaTrackConstraints;
	/** End of the "no flash" line, e.g. "Scan near a light or type the code." */
	tip: string;
};

export class Torch {
	can = $state(false); // this camera says it has a flash
	on = $state(false);
	phone = $state(false); // touch phone: the button shows even before the browser reports a flash
	hunting = $state(false); // trying the other back cameras
	noFlash = $state(false); // no back camera lets a web page use the flash (for this camera screen)
	note = $state('');
	#host: TorchHost;
	#recheck: ReturnType<typeof setTimeout> | undefined;

	constructor(host: TorchHost) {
		this.#host = host;
	}

	get show() {
		return this.can || (this.phone && !this.noFlash);
	}

	/** Call once the camera is playing. wantOn: switch the light on by itself (next photo in a chain). */
	started(wantOn = false) {
		clearTimeout(this.#recheck);
		this.note = '';
		this.on = false;
		this.phone = matchMedia('(pointer: coarse)').matches;
		this.can = hasTorch(this.#host.stream());
		if (this.can) {
			if (wantOn) void this.set(true);
			return;
		}
		// some Android phones report the flash a moment after the camera starts
		this.#recheck = setTimeout(() => {
			if (!this.#host.live()) return;
			this.can = hasTorch(this.#host.stream());
			if (this.can && wantOn) void this.set(true);
		}, 700);
	}

	/** The camera stopped: the light is off with it. */
	reset() {
		clearTimeout(this.#recheck);
		this.on = false;
		this.can = false;
	}

	/** The Torch button. hunt = false while recording: switching cameras would break the video. */
	async toggle(hunt = true) {
		this.note = '';
		this.can ||= hasTorch(this.#host.stream());
		if (!this.can) {
			if (!hunt) return;
			await this.#findFlashCamera();
			if (!this.can || !this.#host.live()) return;
		}
		await this.set(!this.on);
	}

	async set(next: boolean) {
		const track = this.#host.stream()?.getVideoTracks()[0];
		if (!track) return;
		try {
			await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
			this.on = next; // kept here: iPhone Safari's getSettings() reports the torch one step late
		} catch {
			this.on = false;
			this.note = "Couldn't switch the torch. Close the camera and open it again.";
		}
	}

	/** Open one back camera in place of the current one. Phones open one camera at a time, so the old one stops first. */
	async #open(deviceId: string) {
		const old = this.#host.stream();
		old?.getVideoTracks().forEach((t) => t.stop());
		const s = await navigator.mediaDevices.getUserMedia({ video: { ...this.#host.size, deviceId: { exact: deviceId } }, audio: false });
		if (!this.#host.live()) {
			s.getTracks().forEach((t) => t.stop()); // closed meanwhile
			throw new Error('closed');
		}
		await this.#host.swap(new MediaStream([...s.getVideoTracks(), ...(old?.getAudioTracks() ?? [])]));
		this.can = hasTorch(s);
		if (!this.can) {
			await later(400);
			this.can = hasTorch(s);
		}
		return this.can;
	}

	/** The current camera has no flash: try the phone's other back cameras, main lenses first, and keep the one that
	 *  has it (remembered on this phone). None has it → back to the first camera and a one-line note. */
	async #findFlashCamera() {
		this.hunting = true;
		const first = camId(this.#host.stream());
		try {
			const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId && d.deviceId !== first);
			let backs = cams.filter((d) => /back|rear|environment/i.test(d.label));
			if (!backs.length) backs = cams.filter((d) => !/front|user|face/i.test(d.label));
			const side = (d: MediaDeviceInfo) => Number(/ultra|wide|tele|macro|depth/i.test(d.label));
			backs.sort((a, b) => side(a) - side(b));
			for (const d of backs) {
				if (!this.#host.live()) return;
				if (await this.#open(d.deviceId).catch(() => false)) {
					saved.set(d.deviceId);
					return;
				}
			}
			if (!this.#host.live()) return;
			const cur = this.#host.stream();
			if (first && (!liveVideo(cur) || camId(cur) !== first)) await this.#open(first).catch(() => false);
			if (!liveVideo(this.#host.stream())) {
				this.#host.lost();
				return;
			}
			this.noFlash = true;
			this.note = `This phone's browser won't let web pages use the flash. ${this.#host.tip}`;
		} catch {
			this.note = "Couldn't reach the flash on this phone.";
		} finally {
			this.hunting = false;
		}
	}
}
