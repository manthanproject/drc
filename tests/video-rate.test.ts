import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overshoot, learn, askFor, projected, copyShape } from '../src/lib/video-rate.ts';

test('a phone that records heavier than asked: measured, then asked for less', () => {
	const f = overshoot(1_100_000, 12_000_000, 54)!; // the recorder of 24 Dec: about 1.8 Mbps for 1.1 asked
	assert.ok(f > 1.6 && f < 1.65, String(f));
	const ask = askFor(1_100_000, f);
	assert.ok(ask > 660_000 && ask < 690_000, String(ask));
	assert.ok(Math.abs(ask * f - 1_100_000) < 1000); // lands on the wanted bitrate
});

test('never asks for more than wanted, never for almost nothing', () => {
	assert.equal(askFor(1_100_000, null), 1_100_000);
	assert.equal(askFor(1_100_000, 0.5), 1_100_000); // a phone that records lighter is left alone
	assert.equal(askFor(300_000, 4), 250_000);
	assert.equal(overshoot(1_100_000, 9_000_000_000, 60), 4); // nonsense is capped
});

test('too short or empty pieces teach nothing; one odd video counts half', () => {
	assert.equal(overshoot(1_100_000, 500_000, 2), null);
	assert.equal(overshoot(0, 500_000, 20), null);
	assert.equal(overshoot(1_100_000, 0, 20), null);
	assert.equal(learn(null, 1.6), 1.6);
	assert.ok(Math.abs(learn(1.6, 1.8) - 1.7) < 1e-9);
	assert.equal(learn(null, 4), 2); // capped: the next recording must not turn blurry
	assert.equal(learn(1.6, 4), 1.8);
});

test('size the whole video will have', () => {
	assert.equal(projected(3_000_000, 15, 60), 12_000_000);
	assert.equal(projected(3_000_000, 0, 60), 0);
});

test('a copy is never bigger than the video; a 4K packing video keeps enough picture for its label', () => {
	assert.deepEqual(copyShape(3840, 2160), { w: 2560, h: 1440, fps: 10 });
	assert.deepEqual(copyShape(2160, 3840), { w: 1440, h: 2560, fps: 10 });
	assert.deepEqual(copyShape(1920, 1080), { w: 1280, h: 720, fps: 30 }); // as before
	assert.deepEqual(copyShape(720, 1280), { w: 720, h: 1280, fps: 30 }); // DRC's own recording
	assert.deepEqual(copyShape(2304, 1296), { w: 2304, h: 1296, fps: 10 });
	assert.deepEqual(copyShape(641, 361), { w: 642, h: 362, fps: 30 }); // even numbers only
	assert.deepEqual(copyShape(3840, 2160, false), { w: 1280, h: 720, fps: 30 }); // an unboxing video from a 4K phone camera
	assert.deepEqual(copyShape(1920, 1080, true), { w: 1920, h: 1080, fps: 10 }); // a packing video that is not 4K
});
