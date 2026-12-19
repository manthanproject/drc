<script lang="ts">
	import type { Torch } from '#lib/torch.svelte.ts';
	// hunt = false while a video is recording (the camera can't be switched then; on/off still works)
	let { torch, hunt = true }: { torch: Torch; hunt?: boolean } = $props();
</script>

<button type="button" class="torch" class:lit={torch.on} aria-pressed={torch.on} onclick={() => torch.toggle(hunt)} disabled={torch.hunting}>
	<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12z" /><line x1="6" x2="18" y1="6" y2="6" /><line x1="12" x2="12" y1="12" y2="12" /></svg>
	{torch.hunting ? 'Finding the flash…' : torch.on ? 'Torch on' : 'Torch'}
</button>

<style>
	.torch { display: inline-flex; align-items: center; gap: 7px; height: 44px; padding: 0 16px 0 12px; border-radius: 12px; border: 1.5px solid rgba(255, 255, 255, 0.8); background: rgba(0, 0, 0, 0.55); color: #fff; font-weight: 700; font-size: 14px; white-space: nowrap; cursor: pointer; transition: background-color 0.15s ease-out, color 0.15s ease-out; }
	.torch svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
	.torch.lit { background: #facc15; border-color: #facc15; color: #1d1a16; }
	.torch.lit svg { fill: #fff3b0; }
	.torch:disabled { opacity: 0.75; cursor: progress; }
	.torch:active { transform: scale(0.97); }
</style>
