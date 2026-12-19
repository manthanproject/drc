<script lang="ts">
	import BottomNav from '#lib/components/BottomNav.svelte';
	import VideoFixer from '#lib/components/VideoFixer.svelte';
</script>

<svelte:head><title>Fix a video · DRC</title></svelte:head>
<div class="app">
	<header class="topbar mobile-only">
		<a class="back" href="/tickets" aria-label="Back to Tickets">‹</a>
		<h1>Fix a video</h1>
	</header>
	<main class="content">
		<div class="head"><h1 class="desk-only">Fix a video</h1></div>
		<div class="wrap"><VideoFixer /></div>
	</main>
</div>
<BottomNav active="claims" />

<style>
	.wrap { max-width: 680px; }
</style>
