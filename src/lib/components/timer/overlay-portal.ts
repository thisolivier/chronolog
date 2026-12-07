/**
 * Svelte action for the split overlays (timer split, sprint 056-DR; saved-entry split): moves the
 * node to <body>, makes every other top-level element `inert` while it is mounted, and focuses
 * it. Unmounting restores the page.
 */
export function overlayPortal(node: HTMLElement) {
	document.body.appendChild(node);
	const madeInert: Element[] = [];
	for (const sibling of Array.from(document.body.children)) {
		if (sibling === node || sibling.hasAttribute('inert') || sibling.tagName === 'SCRIPT') continue;
		sibling.setAttribute('inert', '');
		madeInert.push(sibling);
	}
	node.focus();
	return {
		destroy() {
			for (const element of madeInert) element.removeAttribute('inert');
			node.remove();
		}
	};
}
