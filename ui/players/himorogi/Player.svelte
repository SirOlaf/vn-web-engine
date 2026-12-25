<script lang="ts">
  import PlayerShell from '../../player/PlayerShell.svelte';
  import {playerEntry} from '../registry.js';
  import SaveFiles from './SaveFiles.svelte';
</script>

<PlayerShell entry={playerEntry('himorogi')} boot={() => import('../../runtimes/himorogi.js')}>
  {#snippet surface()}<div id="himorogi-surface"></div>{/snippet}
  {#snippet textHelp()}
    DOM text places selectable text over the game’s own text for copying and dictionary extensions;
    a custom style shows it in your font instead. Click outside the text to continue. A click still
    takes a choice or a save.
  {/snippet}
  {#snippet saveFiles()}<SaveFiles runtime />{/snippet}
</PlayerShell>
