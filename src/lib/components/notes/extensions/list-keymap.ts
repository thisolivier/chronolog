import { Extension, isAtStartOfNode, isNodeActive, type Editor } from '@tiptap/core';
import { listHelpers } from '@tiptap/extension-list';
import type { ResolvedPos } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Selection } from '@tiptap/pm/state';

/**
 * Backspace / Delete in lists (notes-polish), replacing StarterKit's ListKeymap
 * (`StarterKit.configure({ listKeymap: false })` in NoteEditor.svelte).
 *
 * The stock keymap runs its helpers for every list type in turn. With the caret in a todo nested
 * under a bullet or numbered item, the bullet-item helper also fired (the caret is inside that
 * list item too) and lifted the surrounding items out of their list, so they lost their bullet or
 * number. Here only the helpers of the innermost list item around the caret run.
 *
 * On top of the stock behaviour, for a todo nested directly under a bullet or numbered item:
 * - Backspace or Delete in an empty todo removes it (and its task list when it was the last one);
 * - deleting a selection that covers whole todo lines (todo start to the next line's start, as a
 *   triple-click selects) removes those todos instead of merging the next line into them.
 */

const LIST_TYPES = [
	{ itemName: 'listItem', wrapperNames: ['bulletList', 'orderedList'] },
	{ itemName: 'taskItem', wrapperNames: ['taskList'] }
];

/** The innermost list item (bullet, numbered or todo) around the selection start, by name */
function innermostListItemName(state: EditorState): string | null {
	const { $from } = state.selection;
	for (let depth = $from.depth; depth > 0; depth -= 1) {
		const name = $from.node(depth).type.name;
		if (LIST_TYPES.some((listType) => listType.itemName === name)) return name;
	}
	return null;
}

/** The list types whose stock helpers may act: the innermost item's only, or all outside lists */
function listTypesInScope(editor: Editor) {
	const innermost = innermostListItemName(editor.state);
	return LIST_TYPES.filter(
		({ itemName }) => editor.schema.nodes[itemName] !== undefined && (innermost === null || innermost === itemName)
	);
}

/** Depth of the todo whose first paragraph holds `$from`, when that todo sits in a bullet or numbered item */
function nestedTodoDepth(state: EditorState): number | null {
	const { $from } = state.selection;
	const itemDepth = $from.depth - 1;
	if (itemDepth < 3 || $from.node(itemDepth).type.name !== 'taskItem' || $from.index(itemDepth) !== 0) return null;
	return $from.node(itemDepth - 2).type.name === 'listItem' ? itemDepth : null;
}

/**
 * Delete task items `firstIndex..lastIndex` of the task list at `listDepth` around `$from` (in the
 * transaction's unchanged document); the whole task list when they are all of it. Returns the
 * deleted range's start.
 */
function deleteTodos(transaction: Transaction, $from: ResolvedPos, listDepth: number, firstIndex: number, lastIndex: number): number {
	const list = $from.node(listDepth);
	if (firstIndex === 0 && lastIndex === list.childCount - 1) {
		transaction.delete($from.before(listDepth), $from.after(listDepth));
		return $from.before(listDepth);
	}
	let start = $from.start(listDepth);
	for (let index = 0; index < firstIndex; index += 1) start += list.child(index).nodeSize;
	let end = start;
	for (let index = firstIndex; index <= lastIndex; index += 1) end += list.child(index).nodeSize;
	transaction.delete(start, end);
	return start;
}

/** Backspace / Delete with the caret in an empty todo nested under a bullet or numbered item */
function deleteEmptyNestedTodo(editor: Editor, direction: -1 | 1): boolean {
	const { state } = editor;
	if (!state.selection.empty) return false;
	const itemDepth = nestedTodoDepth(state);
	if (itemDepth === null) return false;
	const { $from } = state.selection;
	const todo = $from.node(itemDepth);
	if (todo.childCount !== 1 || todo.firstChild?.content.size !== 0) return false;
	return editor.commands.command(({ tr }) => {
		const itemIndex = $from.index(itemDepth - 1);
		const deletedAt = deleteTodos(tr, $from, itemDepth - 1, itemIndex, itemIndex);
		tr.setSelection(Selection.near(tr.doc.resolve(deletedAt), direction)).scrollIntoView();
		return true;
	});
}

/** A selection from a todo's start to the start of the line after one or more whole todos */
function deleteSelectedTodoLines(editor: Editor): boolean {
	const { state } = editor;
	const { $from, $to, empty } = state.selection;
	if (empty || $from.parentOffset !== 0 || $to.parentOffset !== 0) return false;
	const itemDepth = $from.depth - 1;
	if (itemDepth < 1 || $from.node(itemDepth).type.name !== 'taskItem' || $from.index(itemDepth) !== 0) return false;
	const listDepth = itemDepth - 1;
	const list = $from.node(listDepth);
	const firstIndex = $from.index(listDepth);
	let coveredEnd = $from.before(itemDepth);
	let lastIndex = firstIndex - 1;
	for (let index = firstIndex; index < list.childCount; index += 1) {
		const itemEnd = coveredEnd + list.child(index).nodeSize;
		if (itemEnd > $to.pos) break;
		coveredEnd = itemEnd;
		lastIndex = index;
	}
	if (lastIndex < firstIndex) return false;
	// Nothing but node boundaries between the last whole todo and the selection end
	if (Selection.findFrom(state.doc.resolve(coveredEnd), 1, true)?.from !== $to.pos) return false;
	return editor.commands.command(({ tr }) => {
		deleteTodos(tr, $from, listDepth, firstIndex, lastIndex);
		tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map($to.pos)), 1)).scrollIntoView();
		return true;
	});
}

/**
 * Backspace at the start of a list item joins it to the item above, as TipTap's list keymap did up
 * to 3.19 (TipTap 3.2x lifts the item out of its list instead, so it loses its bullet / number).
 * Kept so the security upgrade to TipTap 3.35 does not change how deleting in a list feels.
 */
function joinListItemBackward(editor: Editor, itemName: string): boolean {
	const { state } = editor;
	if (!state.selection.empty || !isNodeActive(state, itemName) || !isAtStartOfNode(state)) return false;
	const listItemPos = listHelpers.findListItemPos(itemName, state);
	if (!listItemPos) return false;
	const previousItem = state.doc.resolve(listItemPos.$pos.pos - 2).node(listItemPos.depth);
	if (!listHelpers.hasListItemBefore(itemName, state) || listHelpers.listItemHasSubList(itemName, state, previousItem)) return false;
	return editor.commands.joinItemBackward();
}

function backspace({ editor }: { editor: Editor }): boolean {
	return (
		deleteSelectedTodoLines(editor) ||
		deleteEmptyNestedTodo(editor, -1) ||
		listTypesInScope(editor).some(
			({ itemName, wrapperNames }) =>
				joinListItemBackward(editor, itemName) || listHelpers.handleBackspace(editor, itemName, wrapperNames)
		)
	);
}

function forwardDelete({ editor }: { editor: Editor }): boolean {
	return (
		deleteSelectedTodoLines(editor) ||
		deleteEmptyNestedTodo(editor, 1) ||
		listTypesInScope(editor).some(({ itemName }) => listHelpers.handleDelete(editor, itemName))
	);
}

export const ChronologListKeymap = Extension.create({
	name: 'chronologListKeymap',

	onBeforeCreate() {
		if (this.editor.extensionManager.extensions.some((extension) => extension.name === 'listKeymap')) {
			console.warn('ChronologListKeymap replaces ListKeymap: configure StarterKit with `listKeymap: false`');
		}
	},

	addKeyboardShortcuts() {
		return {
			Backspace: backspace,
			'Mod-Backspace': backspace,
			Delete: forwardDelete,
			'Mod-Delete': forwardDelete
		};
	}
});
