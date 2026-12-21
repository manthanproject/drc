import { loadDesk } from '#lib/server/ticket-desk.ts';
import { draftView, type DraftCard } from '#lib/server/reply-drafts.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store' });
	const [desk, drafts] = await Promise.all([
		loadDesk(),
		// drafted replies never break the page (e.g. before migration 0032 is run)
		draftView().catch((e) => {
			console.error('draftView', e);
			return {} as Record<string, DraftCard>;
		})
	]);
	return { ...desk, drafts };
};
