/** Editor pieces behind the Word-style tabs: paragraph spacing, comments, and shaded, bordered table cells. */
import { Extension, Mark, mergeAttributes } from "@tiptap/core";
import { TableCell, TableHeader } from "@tiptap/extension-table";

const px = (el: HTMLElement, p: "marginLeft" | "marginRight" | "marginTop" | "marginBottom") => el.style[p] || null;

/** Indent from the left and right, and space before and after a paragraph. */
export const ParaSpacing = Extension.create({
  name: "paraSpacing",
  addGlobalAttributes() {
    const attr = (key: string, css: string, prop: "marginLeft" | "marginRight" | "marginTop" | "marginBottom") => ({ default: null, parseHTML: (el: HTMLElement) => px(el, prop), renderHTML: (a: any) => (a[key] ? { style: `${css}:${a[key]}` } : {}) });
    return [{ types: ["paragraph", "heading"], attributes: { indentLeft: attr("indentLeft", "margin-left", "marginLeft"), indentRight: attr("indentRight", "margin-right", "marginRight"), spaceBefore: attr("spaceBefore", "margin-top", "marginTop"), spaceAfter: attr("spaceAfter", "margin-bottom", "marginBottom") } }];
  },
});

/** A note attached to some words. The words stay as they are; the note is listed in the Comments pane. */
export const Comment = Mark.create({
  name: "comment", inclusive: false,
  addAttributes() { return { id: { default: "" }, text: { default: "" }, who: { default: "" } }; },
  parseHTML() { return [{ tag: "span[data-comment]", getAttrs: (el) => ({ id: (el as HTMLElement).getAttribute("data-comment") ?? "", text: (el as HTMLElement).getAttribute("data-text") ?? "", who: (el as HTMLElement).getAttribute("data-who") ?? "" }) }]; },
  renderHTML({ HTMLAttributes: a }) { return ["span", { "data-comment": a.id, "data-text": a.text, "data-who": a.who, class: "doc-comment", title: a.text }, 0]; },
});

const cellAttrs = () => ({
  bg: { default: null, parseHTML: (el: HTMLElement) => el.style.backgroundColor || null, renderHTML: () => ({}) },
  fg: { default: null, parseHTML: (el: HTMLElement) => el.style.color || null, renderHTML: () => ({}) },
  bd: { default: null, parseHTML: (el: HTMLElement) => el.style.border || null, renderHTML: () => ({}) },
});
const cellRender = (a: any) => { const s = [a.bg && `background-color:${a.bg}`, a.fg && `color:${a.fg}`, a.bd && `border:${a.bd}`].filter(Boolean).join(";"); return s ? { style: s } : {}; };
export const ShadedCell = TableCell.extend({
  addAttributes() { return { ...this.parent?.(), ...cellAttrs() }; },
  renderHTML({ node, HTMLAttributes }) { return ["td", mergeAttributes(HTMLAttributes, cellRender(node.attrs)), 0]; },
});
export const ShadedHeader = TableHeader.extend({
  addAttributes() { return { ...this.parent?.(), ...cellAttrs() }; },
  renderHTML({ node, HTMLAttributes }) { return ["th", mergeAttributes(HTMLAttributes, cellRender(node.attrs)), 0]; },
});
