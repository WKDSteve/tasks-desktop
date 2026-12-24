// A text field as tall as its text. The browser does it by itself with `field-sizing: content` (Baseline since 2026, so
// not yet in every browser of the target); without it the height is set after every input. The style of the field keeps
// the limits (`min-block-size`, `max-block-size`), beyond which it scrolls.

/** Svelte action of a `<textarea>`. */
export function growField(node: HTMLTextAreaElement): { destroy: () => void } | undefined {
  if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return undefined;
  const fit = (): void => {
    node.style.height = 'auto';
    // the box counts its border, `scrollHeight` does not
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
  };
  fit();
  node.addEventListener('input', fit);
  return { destroy: () => node.removeEventListener('input', fit) };
}
