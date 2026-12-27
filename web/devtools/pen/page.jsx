import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ContentState, Editor, EditorState } from 'draft-js';
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical';
import { registerPlainText } from '@lexical/plain-text';
import { EditorState as PState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { schema } from 'prosemirror-schema-basic';
import { DOMParser as PParser } from 'prosemirror-model';
import Quill from 'quill';
const T = window.TEXT, state = (window.state = {});
const el = (id) => document.getElementById(id);
function Controlled() { const [v, set] = useState(T); state.react = () => v; return <textarea id="react" value={v} onChange={(e) => set(e.target.value)} rows={4} cols={80} />; }
createRoot(el('r1')).render(<Controlled />);
function Draft() { const [s, set] = useState(() => EditorState.createWithContent(ContentState.createFromText(T))); state.draft = () => s.getCurrentContent().getPlainText(); return <Editor editorState={s} onChange={set} />; }
createRoot(el('draft')).render(<Draft />);
const lex = createEditor({ onError: (e) => { throw e; } }); lex.setRootElement(el('lexical')); registerPlainText(lex);
lex.update(() => { const root = $getRoot(); for (const l of T.split('\n').filter(Boolean)) { const p = $createParagraphNode(); p.append($createTextNode(l)); root.append(p); } });
state.lexical = () => lex.getEditorState().read(() => $getRoot().getTextContent());
const src = document.createElement('div'); src.innerHTML = T.split('\n').filter(Boolean).map((l) => `<p>${l}</p>`).join('');
const pm = new EditorView(el('pm'), { state: PState.create({ schema, doc: PParser.fromSchema(schema).parse(src) }) });
state.pm = () => pm.state.doc.textBetween(0, pm.state.doc.content.size, '\n');
const q = new Quill('#quill'); q.setText(T); state.quill = () => q.getText();
