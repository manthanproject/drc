// Made-up claim files for the rig: a 56 MB "packing video", an "unboxing video" and photos. Not real videos: only sizes and bytes count.
import { writeFileSync } from 'node:fs';
const { FAKE_DRIVE_DIR: dir, FAKE_DROPPY: log } = process.env;
const file = (id, size, video) => {
	const b = Buffer.alloc(size);
	for (let i = 0; i < size; i += 997) b[i] = (i / 997) % 251; // so a piece in the wrong place is noticed
	if (video) b.write('ftypisom', 4, 'latin1');
	else b.set([0xff, 0xd8, 0xff], 0);
	writeFileSync(`${dir}/${id}`, b);
};
file('PACKVIDEO9011', 56_200_000, true);
file('PACKLABEL9011', 1_400_000, false);
file('UNBOXVIDEO9011', 8_300_000, true);
file('COLLAGE9011', 900_000, false);
writeFileSync(log, JSON.stringify([
	['Tracking ID', 'Order Name', 'Video File ID', 'Front Photo ID', 'Back Photo ID', 'Label Photo ID', 'Files Deleted'],
	['7D100000011', '#Dropy-9011', 'PACKVIDEO9011', '', '', 'PACKLABEL9011', ''],
	['7D100000002', '#Dropy-9002', 'PACKVIDEO9002', '', '', '', 'yes'],
	['100000000000007', '#Dropy-9007E', '1PACKVIDEO9007abcdefghijklmnopqrs', '', '', '', ''] // as long as a real Drive id
]));
