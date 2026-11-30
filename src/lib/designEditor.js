// The design editor and the 3D view open inside the app (components/DesignEditorOverlay.jsx),
// over the page the person was on, so closing one puts them straight back where they were.
// They are separate pages (public/design-editor.html, public/porch-3d.html) shown in a frame;
// a drawing still reaches the builder that opened it (lib/drawingLink.js), because a frame
// is its own document.
export const OPEN_EVENT = 'qx-open-design'
export function openDesignEditor(url, title = 'Design') {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { url, title } }))
}
