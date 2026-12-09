import { loadDesk } from '#lib/server/ticket-desk.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store' });
	return loadDesk();
};
