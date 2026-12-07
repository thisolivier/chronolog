import { describe, it, expect } from 'vitest';
import { buildPrintDocument } from './note-print';

describe('buildPrintDocument', () => {
	it('contains only the note body, its ID and print styles', () => {
		const html = buildPrintDocument({
			title: 'Kickoff <notes>',
			noteId: 'ACME.20261103.001',
			bodyHtml: '<ul><li><p>one</p></li></ul>'
		});
		expect(html).toContain('<title>Kickoff &lt;notes&gt;</title>');
		expect(html).toContain('ACME.20261103.001');
		expect(html).toContain('<ul><li><p>one</p></li></ul>');
		expect(html).toContain('list-style-type: disc');
		expect(html).not.toContain('Loading note');
	});

	it('falls back to the note ID as the document title', () => {
		expect(buildPrintDocument({ title: '', noteId: 'N1', bodyHtml: '' })).toContain('<title>N1</title>');
	});

	it('prints on load with a Print button only as a standalone page (desktop app)', () => {
		const inPage = buildPrintDocument({ title: 'T', noteId: 'N1', bodyHtml: '<p>x</p>' });
		expect(inPage).not.toContain('<script>');
		expect(inPage).not.toContain('note-print-actions');
		const standalone = buildPrintDocument({ title: 'T', noteId: 'N1', bodyHtml: '<p>x</p>', standalone: true });
		expect(standalone).toContain('window.print()');
		expect(standalone).toContain('Print or save as PDF');
		expect(standalone).toContain('@media print { .note-print-actions { display: none; } }');
	});
});
