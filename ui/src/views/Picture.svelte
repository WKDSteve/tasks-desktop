<script lang="ts">
  // A picture from a `blob:` address the page made (`lib/pictures.ts`): a raster image as `<img>`, anything else (an
  // SVG) only as the background of an element with `role="img"` (the kit's `Picture`), which no browser offers to open
  // on its own, so the SVG never becomes a document in the origin of the hub (docs/SECURITY.md, "Images of an item").
  // Both carry the class `picture`: the places style it by that class, never by the tag.
  import KitPicture from 'appkit-ui/Picture.svelte';
  import { drawnAsBackground } from '../lib/pictures';

  let {
    src,
    alt,
    size,
    cls = '',
    fit = 'contain',
    ...data
  }: {
    src: string;
    /** The description; empty for a picture that only decorates (hidden from screen readers). */
    alt: string;
    /** A square of this many pixels; without it the picture keeps its own size. */
    size?: number;
    cls?: string;
    /** How a picture fills a box of other proportions (a small square thumbnail takes `cover`). */
    fit?: 'contain' | 'cover';
    /** Data attributes the tests find the picture by. */
    [key: `data-${string}`]: string | boolean | undefined;
  } = $props();
</script>

<KitPicture {src} {alt} background={drawnAsBackground(src)} {size} {cls} {fit} {...data} />
