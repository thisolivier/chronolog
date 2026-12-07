// @vitest-environment jsdom

/**
 * Deleting a todo nested in a bullet or numbered list (owner bug report, notes-polish): only that
 * todo goes. The stock ListKeymap also ran its bullet-item handler for the todo's parent item,
 * which lifted the surrounding list items out of their list (they lost their bullet or number).
 */
import { describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from 'tiptap-markdown';
import { TextSelection } from '@tiptap/pm/state';
import { MarkdownText } from './markdown-text';
import { TaskListExtensions } from './task-list';

/** As registered in NoteEditor.svelte: StarterKit's own list keymap is replaced (`listKeymap: false`). */
function createTestEditor(markdown: string) {
	return new Editor({
		extensions: [
			StarterKit.configure({ heading: false, codeBlock: false, text: false, link: false, listKeymap: false }),
			MarkdownText,
			Markdown,
			...TaskListExtensions
		],
		content: markdown
	});
}

function getMarkdown(editor: Editor): string {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return (editor.storage as any).markdown.getMarkdown();
}

/** Press a key through the editor's keymaps, as a keystroke would. */
function press(editor: Editor, key: string, modifiers: KeyboardEventInit = {}): boolean {
	const event = new KeyboardEvent('keydown', { key, ...modifiers });
	return editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, event)) ?? false;
}

/** The document position of `text`'s first character. */
function positionOf(editor: Editor, text: string): number {
	let found = -1;
	editor.state.doc.descendants((node, position) => {
		if (found < 0 && node.isText && node.text?.includes(text)) found = position + node.text.indexOf(text);
	});
	if (found < 0) throw new Error(`"${text}" not in the note`);
	return found;
}

/** Empty the todo reading `@` (markdown cannot hold an empty todo) and put the caret in it. */
function caretInEmptyTodo(editor: Editor) {
	const marker = positionOf(editor, '@');
	editor.view.dispatch(editor.state.tr.delete(marker, marker + 1));
	editor.commands.setTextSelection(marker);
	expect(editor.state.selection.$from.node(-1).type.name).toBe('taskItem');
}

function select(editor: Editor, from: number, to: number) {
	editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)));
}

/** The paragraph's text holding the caret */
const caretText = (editor: Editor) => editor.state.selection.$from.parent.textContent;

describe('Backspace on an empty todo nested in a list', () => {
	it('removes the only todo under a bullet item and its empty task list', () => {
		const editor = createTestEditor('- topic\n  - [ ] @\n- next');
		caretInEmptyTodo(editor);
		expect(press(editor, 'Backspace')).toBe(true);
		expect(getMarkdown(editor)).toBe('- topic\n- next');
		expect(caretText(editor)).toBe('topic');
		expect(editor.state.selection.$from.parentOffset).toBe('topic'.length);
	});

	it('removes a last todo under a numbered item, keeping the numbers', () => {
		const editor = createTestEditor('1. one\n2. two\n   - [ ] a\n   - [ ] @\n3. three');
		caretInEmptyTodo(editor);
		press(editor, 'Backspace');
		expect(getMarkdown(editor)).toBe('1. one\n2. two\n   - [ ] a\n3. three');
		expect(caretText(editor)).toBe('a');
	});

	it('removes a first todo under a numbered item, keeping the numbers', () => {
		const editor = createTestEditor('1. one\n2. two\n   - [ ] @\n   - [x] b\n3. three');
		caretInEmptyTodo(editor);
		press(editor, 'Backspace');
		expect(getMarkdown(editor)).toBe('1. one\n2. two\n   - [x] b\n3. three');
		expect(caretText(editor)).toBe('two');
	});

	it('Mod-Backspace does the same', () => {
		const editor = createTestEditor('- topic\n  - [ ] @\n- next');
		caretInEmptyTodo(editor);
		// jsdom is not a Mac, so Mod is Ctrl
		press(editor, 'Backspace', { ctrlKey: true });
		expect(getMarkdown(editor)).toBe('- topic\n- next');
	});

	it('Delete removes it too, the caret moving to the next line', () => {
		const editor = createTestEditor('1. one\n   - [ ] @\n2. two');
		caretInEmptyTodo(editor);
		expect(press(editor, 'Delete')).toBe(true);
		expect(getMarkdown(editor)).toBe('1. one\n2. two');
		expect(caretText(editor)).toBe('two');
	});

	it('at the start of a filled todo, joins it to the todo above without touching the list', () => {
		const editor = createTestEditor('1. one\n   - [ ] a\n   - [ ] b\n2. two');
		editor.commands.setTextSelection(positionOf(editor, 'b'));
		press(editor, 'Backspace');
		expect(getMarkdown(editor)).toBe('1. one\n   - [ ] ab\n2. two');
	});
});

describe('deleting a selected todo line nested in a list', () => {
	it('a selection from the todo start to the next line start removes just that todo', () => {
		const editor = createTestEditor('1. one\n2. two\n   - [ ] todo\n3. three');
		select(editor, positionOf(editor, 'todo'), positionOf(editor, 'three'));
		expect(press(editor, 'Backspace')).toBe(true);
		expect(getMarkdown(editor)).toBe('1. one\n2. two\n3. three');
		expect(caretText(editor)).toBe('three');
	});

	it('works for several whole todo lines and with Delete', () => {
		const editor = createTestEditor('- topic\n  - [ ] alpha\n  - [x] beta\n  - [ ] gamma\n- next');
		select(editor, positionOf(editor, 'alpha'), positionOf(editor, 'gamma'));
		press(editor, 'Delete');
		expect(getMarkdown(editor)).toBe('- topic\n  - [ ] gamma\n- next');
	});

	it('a selection from the line above to the todo end removes just that todo', () => {
		const editor = createTestEditor('1. one\n2. two\n   - [ ] todo\n3. three');
		select(editor, positionOf(editor, 'two') + 3, positionOf(editor, 'todo') + 4);
		press(editor, 'Backspace');
		expect(getMarkdown(editor)).toBe('1. one\n2. two\n3. three');
	});
});

describe('lists that are not nested todos keep the stock behaviour', () => {
	it('Backspace on an empty top-level todo still joins it to the todo above', () => {
		const editor = createTestEditor('- [ ] a\n- [ ] @\n\nafter');
		caretInEmptyTodo(editor);
		press(editor, 'Backspace');
		expect(caretText(editor)).toBe('a');
		expect(getMarkdown(editor)).toBe('- [ ] a\n\nafter');
	});

	it('Backspace on an empty first top-level todo still turns it into a paragraph', () => {
		const editor = createTestEditor('before\n\n- [ ] @\n- [ ] b');
		caretInEmptyTodo(editor);
		press(editor, 'Backspace');
		expect(editor.state.selection.$from.node(-1).type.name).toBe('doc');
		expect(getMarkdown(editor)).toContain('- [ ] b');
	});

	it('Backspace at the start of a nested bullet under a todo leaves the todo alone', () => {
		const editor = createTestEditor('- [ ] task\n  - sub\n- [ ] next');
		editor.commands.setTextSelection(positionOf(editor, 'sub'));
		press(editor, 'Backspace');
		expect(getMarkdown(editor)).toContain('- [ ] task');
		expect(getMarkdown(editor)).toContain('- [ ] next');
	});

	it('Backspace at the start of a second bullet joins it to the first', () => {
		const editor = createTestEditor('- a\n- b');
		editor.commands.setTextSelection(positionOf(editor, 'b'));
		press(editor, 'Backspace');
		expect(getMarkdown(editor)).toBe('- ab');
	});
});
