<script lang="ts">
  import SaveFiles from '../../player/SaveFiles.svelte';
  import {activeHimorogiGame} from '../../player/himorogi-library.js';
  import {himorogiSaveFiles} from './save-files.js';

  let {runtime = false, heading = true}: {runtime?: boolean; heading?: boolean} = $props();
  const adapter = $derived(himorogiSaveFiles($activeHimorogiGame));
</script>

<SaveFiles {adapter} {runtime} {heading} />
