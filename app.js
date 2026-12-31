import { MAX_PASTE_LENGTH, NOTE_PRIORITIES, getImportData, isValidId, moveItem, uid } from "./js/data.js";
import { normalizeHttpUrl, renderLinks, renderMarkdown } from "./js/formatting.js";
import {
  isQuotaError,
  loadNotes,
  loadStoredString,
  persistNotes,
  persistStoredString,
  removeStoredValue,
  replaceNotesFromImport
} from "./js/storage.js";

const CONTENT_SAVE_DELAY_MS = 500;
const DEFAULT_PANEL_WIDTH = 400;
const MIN_LEFT_PANEL_WIDTH = 340;
const MIN_DETAIL_PANEL_WIDTH = 360;
const PANEL_WIDTH_STORAGE_KEY = "notes-panel-width";
const CURRENT_NOTE_STORAGE_KEY = "notes-current-note-id";
const NOTE_SORT_STORAGE_KEY = "notes-sort-mode";
const PRIORITY_CYCLE = NOTE_PRIORITIES.slice().reverse();
const NOTE_SORT_MODES = Object.freeze(["manual", "date", "priority"]);
const PRIORITY_RANK = Object.freeze({ high: 0, medium: 1, low: 2 });
const SECTION_CONTENT_ANIMATION_MS = 160;

let storageErrorShown = false;
let contentSaveTimer = null;
let notes = loadNotes();
let currentNoteId = loadCurrentNoteId();
let noteSortMode = loadNoteSortMode();
let noteSearchQuery = "";

let container;
const listContainer   = document.getElementById("notesListContainer");
const detailContainer = document.getElementById("notesDetailContainer");
const detailSections = document.getElementById("detailSections");
const liveProgress = document.getElementById("liveProgress");
const sectionPaneOverlay = document.getElementById("sectionPaneOverlay");
const sectionPaneTitle = document.getElementById("sectionPaneTitle");
const sectionPaneBody = document.getElementById("sectionPaneBody");
const sectionPaneEdit = document.getElementById("sectionPaneEdit");
const sectionPaneCopy = document.getElementById("sectionPaneCopy");
const sectionPaneCopyLabel = document.getElementById("sectionPaneCopyLabel");
const sectionPaneClose = document.getElementById("sectionPaneClose");
const sectionUndoBar = document.getElementById("sectionUndoBar");
const sectionUndo = document.getElementById("sectionUndo");
const sectionUndoDismiss = document.getElementById("sectionUndoDismiss");
const panelLeft       = document.getElementById("panelLeft");
const panelRight      = document.getElementById("panelRight");
const resizeHandle    = document.getElementById("resizeHandle");
const scrollThumb     = document.getElementById("scrollThumb");
const toggleAllIcon   = document.getElementById("toggleAllIcon");
const toggleAllText   = document.getElementById("toggleAllText");
const detailDateRange = document.getElementById("detailDateRange");
const viewOptions = document.querySelectorAll("button[data-view-mode]");
const detailHeadingElement = document.getElementById("detailTitle");
const detailTitleInput = document.getElementById("detailTitleInput");
const editNoteTitleBtn = document.getElementById("editNoteTitleBtn");
function updatePreviewFade(preview) {
  preview.classList.toggle("has-more-text", preview.scrollHeight > preview.clientHeight + 1);
}

const previewResizeObserver = new ResizeObserver((entries) => {
  entries.forEach(({ target }) => updatePreviewFade(target));
});

const VIEW_MODE_STORAGE_KEY = "notes-view-mode";
let viewMode = loadStoredString(VIEW_MODE_STORAGE_KEY) === "live" ? "live" : "developer";

let viewModeAnimation;
let openSectionPane = null;
const sectionPane = sectionPaneBody.closest(".section-pane");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let deletedSection = null;

function updateSectionUndo() {
  sectionUndoBar.hidden = !deletedSection;
}

sectionUndo.addEventListener("click", () => {
  if (!deletedSection) return;
  const { note, section, index } = deletedSection;
  note.sections.splice(index, 0, section);
  deletedSection = null;
  save();
  render();
  announce("Section restored.");
  focusByDataAttribute(".section-drag-handle", "sectionId", section.id);
});

sectionUndoDismiss.addEventListener("click", () => {
  deletedSection = null;
  updateSectionUndo();
  document.getElementById("addSectionBtn").focus();
});

function animateSectionPane(card, closing) {
  if (viewMode !== "live" || reduceMotion.matches || !sectionPane.animate) return null;
  const tile = card.getBoundingClientRect();
  const pane = sectionPane.getBoundingClientRect();
  if (!tile.width || !tile.height || !pane.width || !pane.height) return null;
  const tileFrame = {
    transform: `translate(${tile.left - pane.left}px, ${tile.top - pane.top}px) scale(${tile.width / pane.width}, ${tile.height / pane.height})`,
    opacity: 0.5
  };
  const paneFrame = { transform: "none", opacity: 1 };
  return sectionPane.animate(closing ? [paneFrame, tileFrame] : [tileFrame, paneFrame], {
    duration: closing ? 170 : 220,
    easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
    fill: "both"
  });
}

function showSectionPane(card, returnFocus, title, content, editContent) {
  if (openSectionPane) return;
  content.blur();
  openSectionPane = { card, returnFocus, content, editContent, scrollTop: content.scrollTop };
  sectionPaneTitle.textContent = title.textContent;
  sectionPaneCopyLabel.textContent = "Copy text";
  sectionPaneBody.appendChild(content);
  sectionPaneOverlay.hidden = false;
  for (const item of panelRight.children) {
    if (item !== sectionPaneOverlay) item.inert = true;
  }
  content.scrollTop = 0;
  sectionPaneClose.focus();
  const pane = openSectionPane;
  const animation = animateSectionPane(card, false);
  pane.animation = animation;
  animation?.finished.then(() => animation.cancel(), () => {});
}

function closeSectionPane(restoreFocus = true) {
  if (!openSectionPane) return;
  const pane = openSectionPane;
  if (restoreFocus && pane.closing) return;
  pane.animation?.cancel();
  const animation = restoreFocus ? animateSectionPane(pane.card, true) : null;
  if (animation) {
    pane.closing = true;
    pane.animation = animation;
    animation.finished.then(() => {
      if (openSectionPane === pane) finishClosingSectionPane(true);
    }, () => {});
    return;
  }
  finishClosingSectionPane(restoreFocus);
}

function finishClosingSectionPane(restoreFocus) {
  const { card, returnFocus, content, scrollTop } = openSectionPane;
  openSectionPane.animation?.cancel();
  openSectionPane = null;
  content.blur();
  card.appendChild(content);
  content.scrollTop = scrollTop;
  sectionPaneOverlay.hidden = true;
  for (const item of panelRight.children) item.inert = false;
  if (restoreFocus) returnFocus.focus({ preventScroll: true });
}

sectionPaneClose.addEventListener("click", () => closeSectionPane());
sectionPaneEdit.addEventListener("click", () => openSectionPane?.editContent());
sectionPaneCopy.addEventListener("click", async () => {
  const pane = openSectionPane;
  if (!pane) return;
  const text = pane.content.innerText;
  if (!text.trim()) {
    announce("There is no section text to copy.");
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (openSectionPane !== pane) return;
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(pane.content);
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      if (!document.execCommand("copy")) throw new Error("Copy unavailable");
      selection.removeAllRanges();
    } catch {
      sectionPaneCopyLabel.textContent = "Text selected";
      announce("Section text selected. Use your device's Copy command.");
      return;
    }
  }

  if (openSectionPane === pane) {
    sectionPaneCopyLabel.textContent = "Copied";
    announce("Section text copied.");
  }
});
sectionPaneOverlay.addEventListener("click", (event) => {
  if (event.target === sectionPaneOverlay) closeSectionPane();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && openSectionPane && !activeModal) {
    event.preventDefault();
    closeSectionPane();
  }
});

function applyViewMode(mode) {
  const nextMode = mode === "live" ? "live" : "developer";
  const changed = nextMode !== viewMode;
  if (changed) closeSectionPane(false);
  viewMode = nextMode;
  panelRight.classList.toggle("live-mode", viewMode === "live");
  for (const option of viewOptions) {
    const active = option.dataset.viewMode === viewMode;
    option.classList.toggle("is-active", active);
    option.setAttribute("aria-pressed", String(active));
  }
  persistStoredString(VIEW_MODE_STORAGE_KEY, viewMode);

  if (!changed) return;
  detailContainer.scrollTop = 0;
  viewModeAnimation?.cancel();
  if (!panelRight.classList.contains("open") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  viewModeAnimation = detailSections.animate?.(
    [{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "translateY(0)" }],
    { duration: 180, easing: "ease-out" }
  );
}
for (const option of viewOptions) {
  option.addEventListener("click", () => applyViewMode(option.dataset.viewMode));
}
applyViewMode(viewMode);


function findNoteById(id) {
  if (!isValidId(id)) return null;
  const note = notes.find((candidate) => candidate?.id === id);
  return note && Array.isArray(note.sections) ? note : null;
}

function loadCurrentNoteId() {
  const savedId = loadStoredString(CURRENT_NOTE_STORAGE_KEY);
  if (savedId && findNoteById(savedId)) return savedId;
  if (savedId) removeStoredValue(CURRENT_NOTE_STORAGE_KEY);
  return null;
}

function setCurrentNoteId(noteId) {
  if (noteId !== currentNoteId) detailTitleInput.blur();
  currentNoteId = noteId;
  if (noteId === null) {
    removeStoredValue(CURRENT_NOTE_STORAGE_KEY);
  } else {
    persistStoredString(CURRENT_NOTE_STORAGE_KEY, noteId);
  }
}

function loadNoteSortMode() {
  const savedMode = loadStoredString(NOTE_SORT_STORAGE_KEY);
  // Preserve the selected mode for browsers that received the former Name option.
  if (savedMode === "name") return "date";
  return NOTE_SORT_MODES.includes(savedMode) ? savedMode : "manual";
}

function setNoteSortMode(mode) {
  noteSortMode = NOTE_SORT_MODES.includes(mode) ? mode : "manual";
  persistStoredString(NOTE_SORT_STORAGE_KEY, noteSortMode);
}

function sortActiveNotes(activeNotes) {
  if (noteSortMode === "manual") return activeNotes;
  return [...activeNotes].sort((a, b) => {
    if (noteSortMode === "priority") {
      const rankDifference = (PRIORITY_RANK[a.priority] ?? Number.MAX_SAFE_INTEGER) -
        (PRIORITY_RANK[b.priority] ?? Number.MAX_SAFE_INTEGER);
      if (rankDifference !== 0) return rankDifference;
      return (b.createdAt || 0) - (a.createdAt || 0);
    }
    if (noteSortMode === "date") {
      return (b.createdAt || 0) - (a.createdAt || 0);
    }
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  });
}

function announce(message) {
  document.getElementById("announcements").textContent = message;
}

function focusByDataAttribute(selector, attribute, value) {
  requestAnimationFrame(() => {
    const element = Array.from(document.querySelectorAll(selector))
      .find((candidate) => candidate.dataset[attribute] === value);
    element?.focus();
  });
}

function moveNoteWithKeyboard(note, direction) {
  if (noteSortMode !== "manual") {
    announce("Switch sorting to Manual before reordering notes.");
    return;
  }
  if (!note || note.completed) {
    announce("Completed notes are sorted automatically and cannot be reordered.");
    return;
  }
  const group = notes.filter((candidate) => candidate.completed === note.completed);
  const groupIndex = group.indexOf(note);
  const target = group[groupIndex + direction];
  if (!target) {
    announce(`Note is already at the ${direction < 0 ? "top" : "bottom"} of its group.`);
    return;
  }
  moveItem(notes, notes.indexOf(note), notes.indexOf(target));
  save();
  render();
  focusByDataAttribute("#notesListContainer .note[data-id]", "id", note.id);
  announce(`Moved note ${direction < 0 ? "up" : "down"}.`);
}

function moveSectionWithKeyboard(note, section, direction) {
  if (!note || !Array.isArray(note.sections) || !section || !isValidId(section.id)) return;
  const group = note.sections.filter((candidate) => candidate.completed === section.completed);
  const groupIndex = group.indexOf(section);
  const target = group[groupIndex + direction];
  if (!target) {
    announce(`Section is already at the ${direction < 0 ? "top" : "bottom"} of its group.`);
    return;
  }
  moveItem(note.sections, note.sections.indexOf(section), note.sections.indexOf(target));
  save();
  render();
  focusByDataAttribute(".section-drag-handle", "sectionId", section.id);
  announce(`Moved section ${direction < 0 ? "up" : "down"}.`);
}

function clipboardHtmlToMarkdown(html) {
  const parsedHtml = new DOMParser().parseFromString(html, "text/html");
  const blockTags = new Set(["ADDRESS", "ARTICLE", "BLOCKQUOTE", "DIV", "LI", "P", "PRE", "SECTION"]);

  const convertNode = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const tagName = node.tagName;
    if (tagName === "BR") return "\n";

    const childText = Array.from(node.childNodes).map(convertNode).join("");
    if (tagName === "A") {
      const href = normalizeHttpUrl(node.getAttribute("href"));
      const label = childText.trim() || href;
      if (!href) return childText;
      return label === href ? href : `[${label}](${href})`;
    }

    // Each visual block ends one line. Adding a line both before and after it
    // turns adjacent copied terminal commands into double-spaced text.
    return blockTags.has(tagName) ? `${childText}\n` : childText;
  };

  return normalizeAdjacentLinkLines(Array.from(parsedHtml.body.childNodes)
    .map(convertNode)
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n+$/, ""));
}

function normalizeAdjacentLinkLines(text) {
  return String(text).replace(
    /^(\[[^\n]*\]\(https?:\/\/[^\s)]+\))\n{2,}(?=\[[^\n]*\]\(https?:\/\/)/gm,
    "$1\n"
  );
}

function animateSectionContent(content, collapsed) {
  content.getAnimations?.().forEach((animation) => animation.cancel());
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reducedMotion || typeof content.animate !== "function") {
    content.style.display = collapsed ? "none" : "block";
    requestAnimationFrame(updateScrollThumb);
    return;
  }

  if (collapsed) {
    const animation = content.animate(
      [
        { opacity: 1, transform: "translateY(0)" },
        { opacity: 0, transform: "translateY(-4px)" }
      ],
      { duration: SECTION_CONTENT_ANIMATION_MS, easing: "ease-in", fill: "none" }
    );
    animation.onfinish = () => {
      content.style.display = "none";
      requestAnimationFrame(updateScrollThumb);
    };
    return;
  }

  content.style.display = "block";
  const animation = content.animate(
    [
      { opacity: 0, transform: "translateY(-4px)" },
      { opacity: 1, transform: "translateY(0)" }
    ],
    { duration: SECTION_CONTENT_ANIMATION_MS, easing: "ease-out", fill: "none" }
  );
  animation.onfinish = () => requestAnimationFrame(updateScrollThumb);
}

function getSelectionOffsets(element) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return null;

  const beforeStart = range.cloneRange();
  beforeStart.selectNodeContents(element);
  beforeStart.setEnd(range.startContainer, range.startOffset);
  const beforeEnd = range.cloneRange();
  beforeEnd.selectNodeContents(element);
  beforeEnd.setEnd(range.endContainer, range.endOffset);
  return { start: beforeStart.toString().length, end: beforeEnd.toString().length };
}

function selectEditorText(element, start, end) {
  const textNode = element.firstChild;
  if (!textNode) return;
  const range = document.createRange();
  range.setStart(textNode, Math.min(start, textNode.textContent.length));
  range.setEnd(textNode, Math.min(end, textNode.textContent.length));
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function applyEditorFormat(content, format) {
  const text = content.innerText;
  const offsets = getSelectionOffsets(content) || { start: text.length, end: text.length };
  const selectedText = text.slice(offsets.start, offsets.end);
  let replacement = selectedText;
  let selectionStart = offsets.start;
  let selectionEnd = offsets.end;

  if (format === "bold" || format === "italic") {
    const marker = format === "bold" ? "**" : "*";
    const placeholder = format === "bold" ? "bold text" : "italic text";
    const innerText = selectedText || placeholder;
    replacement = `${marker}${innerText}${marker}`;
    selectionStart += marker.length;
    selectionEnd = selectionStart + innerText.length;
  } else if (format === "heading") {
    const innerText = selectedText || "Heading";
    replacement = `# ${innerText}`;
    selectionStart += 2;
    selectionEnd = selectionStart + innerText.length;
  } else if (format === "code") {
    const innerText = selectedText || "code";
    replacement = `\`\`\`\n${innerText}\n\`\`\``;
    selectionStart += 4;
    selectionEnd = selectionStart + innerText.length;
  } else {
    const prefix = format === "checklist" ? "- [ ] " : format === "bullet" ? "- " : null;
    const lineStart = text.lastIndexOf("\n", Math.max(0, offsets.start - 1)) + 1;
    const lineEndIndex = text.indexOf("\n", offsets.end);
    const lineEnd = lineEndIndex === -1 ? text.length : lineEndIndex;
    const sourceLines = text.slice(lineStart, lineEnd).split("\n");
    const lines = sourceLines.length === 1 && sourceLines[0] === "" ? ["Item"] : sourceLines;
    replacement = lines.map((line, index) => {
      if (format === "numbered") return `${index + 1}. ${line}`;
      return `${prefix}${line}`;
    }).join("\n");
    selectionStart = lineStart + (format === "numbered" ? 3 : prefix.length);
    selectionEnd = lineStart + replacement.length;
    content.innerText = text.slice(0, lineStart) + replacement + text.slice(lineEnd);
    content.dispatchEvent(new Event("input", { bubbles: true }));
    selectEditorText(content, selectionStart, selectionEnd);
    return;
  }

  content.innerText = text.slice(0, offsets.start) + replacement + text.slice(offsets.end);
  content.dispatchEvent(new Event("input", { bubbles: true }));
  selectEditorText(content, selectionStart, selectionEnd);
}

function setToggleAllVisibility(visible, disabled = false) {
  const btn = document.getElementById("toggleAll");
  if (!btn) return;
  btn.hidden = !visible;
  btn.disabled = !visible || disabled;
  btn.style.opacity = btn.disabled ? "0.4" : "1";
}

function reportStorageError(error) {
  console.error("Unable to save notes:", error);
  if (storageErrorShown) return;
  storageErrorShown = true;
  const reason = isQuotaError(error)
    ? "Browser storage is full."
    : "Browser storage is unavailable.";
  alert(`${reason} Your changes are still visible, but they will not persist until storage is available.`);
}

function reportImportStorageError(error) {
  console.error("Unable to import notes:", error);
  const reason = isQuotaError(error)
    ? "Browser storage is full."
    : "Browser storage is unavailable.";
  alert(`Import failed: ${reason} Your current notes were not replaced.`);
}

function save() {
  const saved = persistNotes(notes, { onError: reportStorageError });
  if (saved) storageErrorShown = false;
  return saved;
}

function scheduleContentSave() {
  if (contentSaveTimer !== null) clearTimeout(contentSaveTimer);
  contentSaveTimer = setTimeout(() => {
    contentSaveTimer = null;
    save();
  }, CONTENT_SAVE_DELAY_MS);
}

function flushContentSave() {
  if (contentSaveTimer === null) return;
  clearTimeout(contentSaveTimer);
  contentSaveTimer = null;
  save();
}

window.addEventListener("pagehide", flushContentSave);

function formatDate(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}


/* ---------------- RENDER ---------------- */

function render() {
  closeSectionPane(false);
  previewResizeObserver.disconnect();
  const currentNote = findNoteById(currentNoteId);
  const sections = currentNote?.sections ?? [];
  liveProgress.hidden = sections.length === 0;
  liveProgress.textContent = sections.length
    ? `${sections.filter(section => section.completed).length} of ${sections.length} complete`
    : "";
  if (deletedSection?.note !== currentNote) deletedSection = null;
  updateSectionUndo();
  if (currentNoteId !== null && !currentNote) {
    setCurrentNoteId(null);
  }

  container = listContainer;
  container.innerHTML = "";
  renderRoot();

  if (currentNoteId !== null) {
    if (!history.state?.noteOpen) {
      history.pushState({ noteOpen: true }, "");
    }
    container = detailSections;
    container.innerHTML = "";
    detailContainer.classList.add("note-enter");
    setTimeout(() => detailContainer.classList.remove("note-enter"), 180);
    detailHeadingElement.innerHTML = renderLinks(
      currentNote.title
    );
    const hasCompletionRange = currentNote.completed && currentNote.completedAt;
    detailDateRange.hidden = !hasCompletionRange;
    detailDateRange.textContent = hasCompletionRange
      ? `${formatDate(currentNote.createdAt)}-${formatDate(currentNote.completedAt)}`
      : "";
    detailDateRange.setAttribute(
      "aria-label",
      hasCompletionRange
        ? `Created ${formatDate(currentNote.createdAt)}. Completed ${formatDate(currentNote.completedAt)}.`
        : ""
    );
    renderNoteView(currentNoteId);
    panelLeft.classList.add("split");
    panelRight.classList.add("open");
    resizeHandle.classList.add("active");
  } else {
    panelLeft.classList.remove("split");
    panelRight.classList.remove("open");
    resizeHandle.classList.remove("active");
    detailSections.innerHTML = "";
    detailHeadingElement.innerHTML = "";
    detailDateRange.hidden = true;
    detailDateRange.textContent = "";
    detailDateRange.removeAttribute("aria-label");
  }
  requestAnimationFrame(updateScrollThumb);
}

/* -------- ROOT VIEW (FOLDERS) -------- */

function renderRoot() {
  const query = noteSearchQuery.trim().toLocaleLowerCase();
  const visibleNotes = query
    ? notes.filter((note) => {
      const sections = Array.isArray(note.sections) ? note.sections : [];
      const text = [note.title, ...sections.flatMap((section) => [section?.title, section?.content])]
        .filter((value) => typeof value === "string")
        .join(" ")
        .toLocaleLowerCase();
      return text.includes(query);
    })
    : notes;

  if (visibleNotes.length === 0) {
    const empty = document.createElement("div");
    empty.className = "text-center mt-5";
    empty.style.color = "#aaa";
    empty.innerHTML = `
      <div style="font-size:1.2rem">${query ? "🔎 No matching notes" : "📂 No notes yet"}</div>
      <div class="small mt-1">${query ? "Try a different search term" : "Click + to create your first note"}</div>
    `;
    container.appendChild(empty);
    setToggleAllVisibility(false);
    return;
  }

  container.innerHTML = "";

  const active = sortActiveNotes(visibleNotes.filter(n => !n.completed));
  const done = visibleNotes.filter(n => n.completed)
    .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const ordered = [...active, ...done];
  let dividerAdded = false;

  ordered.forEach(note => {
    if (!dividerAdded && note.completed && active.length > 0) {
      const divider = document.createElement("div");
      divider.className = "completed-divider";
      divider.innerText = "Completed";
      container.appendChild(divider);
      dividerAdded = true;
    }

    const card = document.createElement("section");
    card.className = "note note-root-card";
    if (note.completed) card.classList.add("note-completed");
    card.style.cursor = "pointer";
    const canReorder = !note.completed && !query && noteSortMode === "manual";
    card.draggable = canReorder;
    card.tabIndex = 0;
    const priorityLabel = `${note.priority} priority. `;
    const reorderHint = canReorder ? "Press Alt and Up or Down Arrow to reorder." : "";
    card.setAttribute("aria-label", `${note.title}. ${priorityLabel}Press Enter to open. ${reorderHint}`.trim());
    if (canReorder) {
      card.setAttribute("aria-keyshortcuts", "Enter Alt+ArrowUp Alt+ArrowDown");
    }
    card.dataset.id = note.id;
    if (note.id === currentNoteId) card.classList.add("note-active");

    let singleClickTimer = null;

    card.onclick = () => {
      if (title.contentEditable === "true") return;
      if (singleClickTimer !== null) return;
      singleClickTimer = setTimeout(() => {
        singleClickTimer = null;
        if (currentNoteId !== null && currentNoteId !== note.id) {
          detailContainer.classList.remove("note-enter");
          detailContainer.classList.add("note-exit");
          setTimeout(() => {
            detailContainer.classList.remove("note-exit");
            setCurrentNoteId(note.id);
            render();
          }, 180);
        } else {
          setCurrentNoteId(note.id);
          render();
        }
      }, 250);
    };

    card.addEventListener("keydown", (e) => {
      if (e.target !== card) return;
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        if (query) {
          announce("Clear the search before reordering notes.");
          return;
        }
        if (noteSortMode !== "manual") {
          announce("Switch sorting to Manual before reordering notes.");
          return;
        }
        moveNoteWithKeyboard(note, e.key === "ArrowUp" ? -1 : 1);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        card.click();
      }
    });

    card.addEventListener("dragstart", () => {
      card.classList.add("opacity-50");
    });

    card.addEventListener("dragend", () => {
      card.classList.remove("opacity-50");
      save();
      render();
    });

    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      const dragging = document.querySelector(".opacity-50");
      if (!dragging || dragging === card) return;
      const draggedNote = findNoteById(dragging.dataset.id);
      if (!draggedNote || draggedNote.completed || note.completed) return;
      const from = notes.indexOf(draggedNote);
      const to = notes.indexOf(note);
      if (!moveItem(notes, from, to)) return;
      card.parentNode.insertBefore(dragging, from < to ? card.nextSibling : card);
    });

    // Checkbox
    const checkBtn = document.createElement("button");
    checkBtn.className = "check-btn flex-shrink-0" + (note.completed ? " checked" : "");
    checkBtn.title = note.completed ? "Mark incomplete" : "Mark complete";
    checkBtn.setAttribute("aria-label", note.completed ? "Mark note incomplete" : "Mark note complete");
    checkBtn.innerHTML = note.completed
      ? `<i class="bi bi-check-circle-fill" aria-hidden="true"></i>`
      : `<i class="bi bi-circle" aria-hidden="true"></i>`;

    checkBtn.onclick = (e) => {
      e.stopPropagation();
      note.completed = !note.completed;
      note.completedAt = note.completed ? Date.now() : null;
      save();
      render();
    };

    // Folder title
    const title = document.createElement("div");
    title.className = "note-title";
    title.innerHTML = renderLinks(note.title);
    title.style.cursor = "default";

    title.ondblclick = (e) => {
      e.stopPropagation();
      clearTimeout(singleClickTimer);
      singleClickTimer = null;
      title.innerText = note.title;
      title.contentEditable = true;
      title.style.cursor = "text";
      title.focus();
      const range = document.createRange();
      range.selectNodeContents(title);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    };

    let originalTitle = note.title;

    title.onfocus = () => {
      originalTitle = title.innerText;
    };

    title.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        title.blur();
      }
      if (e.key === "Escape") {
        title.innerText = originalTitle;
        title.blur();
      }
    };

    title.onblur = () => {
      title.contentEditable = false;
      const newTitle = title.innerText.trim();
      if (newTitle === "") {
        title.innerHTML = renderLinks(originalTitle);
        return;
      }
      note.title = newTitle;
      save();
      title.innerHTML = renderLinks(note.title);
    };

    attachLinkTooltip(title, (oldText, href) => {
      editLink(oldText, href,
        () => note.title,
        (v) => { note.title = v; },
        () => { title.innerHTML = renderLinks(note.title); }
      );
    });

    // Right-side actions
    const right = document.createElement("div");
    right.className = "note-root-actions";

    const count = document.createElement("span");
    count.className = "note-count small";
    count.innerText = `${note.sections.length}`;

    const deleteBtn = document.createElement("button");
    deleteBtn.className = "btn btn-outline-danger btn-sm icon-btn";
    deleteBtn.title = "Delete note";
    deleteBtn.setAttribute("aria-label", "Delete note");
    deleteBtn.innerHTML = `<i class="bi bi-trash3" aria-hidden="true"></i>`;

    deleteBtn.onclick = (e) => {
      e.stopPropagation();
      if (deleteBtn.dataset.confirm === "true") {
        notes = notes.filter(n => n.id !== note.id);
        save();
        render();
        return;
      }
      deleteBtn.dataset.confirm = "true";
      deleteBtn.innerHTML = `<i class="bi bi-check2" aria-hidden="true"></i>`;
      deleteBtn.classList.remove("btn-outline-danger");
      deleteBtn.classList.add("btn-danger");
      setTimeout(() => {
        deleteBtn.dataset.confirm = "false";
        deleteBtn.innerHTML = `<i class="bi bi-trash3" aria-hidden="true"></i>`;
        deleteBtn.classList.remove("btn-danger");
        deleteBtn.classList.add("btn-outline-danger");
      }, 2000);
    };

    const priorityName = `${note.priority.charAt(0).toUpperCase()}${note.priority.slice(1)}`;
    const priorityDate = document.createElement("button");
    priorityDate.type = "button";
    priorityDate.className = `priority-date note-date priority-${note.priority}`;
    priorityDate.title = `Priority: ${priorityName}. Click to change.`;
    priorityDate.setAttribute("aria-label", `Priority: ${priorityName}. Click to change.`);
    priorityDate.dataset.tooltip = `Priority: ${priorityName}`;

    const priorityDot = document.createElement("span");
    priorityDot.className = "priority-dot";
    priorityDot.setAttribute("aria-hidden", "true");

    const dateLabel = document.createElement("span");
    dateLabel.innerText = note.completed
      ? formatDate(note.completedAt)
      : formatDate(note.createdAt);
    priorityDate.append(priorityDot, dateLabel);
    priorityDate.onclick = (e) => {
      e.stopPropagation();
      const currentIndex = PRIORITY_CYCLE.indexOf(note.priority);
      note.priority = PRIORITY_CYCLE[(currentIndex + 1) % PRIORITY_CYCLE.length];
      save();
      render();
      announce(`Priority set to ${note.priority}.`);
    };

    right.append(priorityDate, count, deleteBtn);
    card.append(checkBtn, title, right);
    container.appendChild(card);
  });

  setToggleAllVisibility(false);
}


/* -------- NOTE VIEW (SECTIONS) -------- */

function renderNoteView(noteId) {
  const note = findNoteById(noteId);
  if (!note) return;

  if (note.sections.length === 0) {
    const empty = document.createElement("div");
    empty.className = "section-empty-state";
    empty.innerHTML = `
      <h2>No sections yet</h2>
      <p>Add a section to start writing in this note.</p>
      <button class="btn btn-sm primary-action first-section-action" type="button">
        <i class="bi bi-plus-lg" aria-hidden="true"></i> Add first section
      </button>
    `;
    empty.querySelector(".first-section-action").addEventListener("click", addSectionToCurrentNote);
    container.appendChild(empty);
    setToggleAllVisibility(true, true);
    return;
  }

  const activeSections = note.sections.filter(s => !s.completed);
  const doneSections = note.sections.filter(s => s.completed);
  const orderedSections = [...activeSections, ...doneSections];
  let sectionDividerAdded = false;

  orderedSections.forEach(section => {
    if (!sectionDividerAdded && section.completed && activeSections.length > 0) {
      const divider = document.createElement("div");
      divider.className = "completed-divider";
      divider.innerText = "Completed";
      container.appendChild(divider);
      sectionDividerAdded = true;
    }
    renderSection(note, section);
  });

  const sectionCount = note.sections.length;

  setToggleAllVisibility(true, sectionCount <= 1);
  updateToggleAllUI(sectionCount > 0 && note.sections.every(s => s.collapsed));

}

/* -------- SECTION -------- */

function renderSection(note, section) {
  if (!note || !Array.isArray(note.sections) || !section || !isValidId(section.id)) return;
  const sec = document.createElement("section");
sec.className = "note";
sec.dataset.sectionId = section.id;

  sec.dataset.id = section.id;

  const header = document.createElement("div");
  header.className = "section-drag-handle d-flex justify-content-between align-items-center";
  header.draggable = true;
  header.tabIndex = 0;
  header.dataset.sectionId = section.id;
  header.setAttribute("aria-label", `${section.title || "Untitled Section"}. Press Alt and Up or Down Arrow to reorder.`);
  header.setAttribute("aria-keyshortcuts", "Enter Alt+ArrowUp Alt+ArrowDown");
  header.style.cursor = "grab";
  header.addEventListener("dragstart", () => {
    sec.classList.add("opacity-50");
  });
  
  header.addEventListener("dragend", () => {
    sec.classList.remove("opacity-50");
    save();
    render();
  });

  header.addEventListener("keydown", (e) => {
    if (e.target !== header) return;
    if (e.key === "Enter") {
      e.preventDefault();
      showSectionPane(sec, header, title, content, enterEditMode);
      return;
    }
    if (!e.altKey) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      moveSectionWithKeyboard(note, section, e.key === "ArrowUp" ? -1 : 1);
    }
  });

sec.addEventListener("dragover", (e) => {
  e.preventDefault();
  const dragging = document.querySelector(".opacity-50");
  if (!dragging || dragging === sec) return;
  const draggedSection = note.sections.find((candidate) => candidate?.id === dragging.dataset.id);
  if (!draggedSection || draggedSection.completed !== section.completed) return;
  const from = note.sections.indexOf(draggedSection);
  const to = note.sections.indexOf(section);
  if (!moveItem(note.sections, from, to)) return;
  sec.parentNode.insertBefore(dragging, from < to ? sec.nextSibling : sec);
});

  if (section.completed) sec.classList.add("note-completed");

  const sectionCheckBtn = document.createElement("button");
  sectionCheckBtn.className = "check-btn flex-shrink-0" + (section.completed ? " checked" : "");
  sectionCheckBtn.title = section.completed ? "Mark incomplete" : "Mark complete";
  sectionCheckBtn.setAttribute("aria-label", section.completed ? "Mark section incomplete" : "Mark section complete");
  sectionCheckBtn.innerHTML = section.completed
    ? `<i class="bi bi-check-circle-fill" aria-hidden="true"></i>`
    : `<i class="bi bi-circle" aria-hidden="true"></i>`;

  sectionCheckBtn.onclick = (e) => {
    e.stopPropagation();
    section.completed = !section.completed;
    save();
    render();
  };

  const title = document.createElement("div");
  title.className = "note-title";
  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "btn btn-sm icon-btn section-open-btn";
  openBtn.title = "Open section";
  openBtn.innerHTML = '<i class="bi bi-arrows-angle-expand" aria-hidden="true"></i>';
  openBtn.addEventListener("click", () => showSectionPane(sec, openBtn, title, content, enterEditMode));

  function updateSectionTitle() {
    const label = section.title || "Untitled Section";
    title.innerHTML = renderLinks(label);
    openBtn.setAttribute("aria-label", `Open section: ${title.textContent}`);
    header.setAttribute("aria-label", `${label}. Press Enter to open or Alt and Up or Down Arrow to reorder.`);
  }

  updateSectionTitle();

  const titleInput = document.createElement("input");
  titleInput.className = "add-note-input section-title-input";
  titleInput.type = "text";
  titleInput.maxLength = 100;
  titleInput.enterKeyHint = "done";
  titleInput.setAttribute("aria-label", "Section title");
  titleInput.hidden = true;

  const editTitleBtn = document.createElement("button");
  editTitleBtn.type = "button";
  editTitleBtn.className = "btn btn-outline-light btn-sm icon-btn section-title-edit";
  editTitleBtn.title = "Rename section";
  editTitleBtn.setAttribute("aria-label", "Rename section");
  editTitleBtn.innerHTML = '<i class="bi bi-pencil-square" aria-hidden="true"></i>';

  function editSectionTitle() {
    if (!titleInput.hidden) return;
    header.draggable = false;
    titleInput.value = section.title;
    title.hidden = true;
    titleInput.hidden = false;
    titleInput.focus();
    titleInput.select();
  }

  function finishSectionTitle(commit) {
    if (titleInput.hidden) return;
    const nextTitle = titleInput.value.trim();
    if (commit && nextTitle && nextTitle !== section.title) {
      section.title = nextTitle.slice(0, titleInput.maxLength);
      save();
    }
    titleInput.hidden = true;
    updateSectionTitle();
    title.hidden = false;
    header.draggable = true;
  }

  title.addEventListener("pointerdown", () => { header.draggable = false; });
  for (const eventName of ["pointerup", "pointercancel", "pointerleave"]) {
    title.addEventListener(eventName, () => { header.draggable = titleInput.hidden; });
  }
  title.addEventListener("click", (event) => {
    if (viewMode !== "live" && !event.target.closest("a[href]") && window.getSelection()?.isCollapsed) {
      editSectionTitle();
    }
  });
  editTitleBtn.addEventListener("click", editSectionTitle);
  titleInput.addEventListener("blur", () => finishSectionTitle(true));
  titleInput.addEventListener("keydown", (event) => {
    if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    finishSectionTitle(event.key === "Enter");
    if (event.key === "Enter" && (!section.collapsed || viewMode === "live")) {
      enterEditMode();
    } else {
      editTitleBtn.focus();
    }
  });

  attachLinkTooltip(title, (oldText, href) => {
    editLink(oldText, href,
      () => section.title || "",
      (v) => { section.title = v; },
      updateSectionTitle
    );
  });

  const actions = document.createElement("div");
  actions.className = "note-actions flex-shrink-0";
  actions.appendChild(editTitleBtn);

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "btn btn-outline-danger btn-sm icon-btn section-delete-btn";

  let confirmDelete = false;
  function setDeleteConfirmation(confirming) {
    confirmDelete = confirming;
    const label = confirming ? "Confirm section deletion" : "Delete section";
    deleteBtn.title = label;
    deleteBtn.setAttribute("aria-label", label);
    deleteBtn.innerHTML = confirming
      ? '<i class="bi bi-check2" aria-hidden="true"></i>'
      : '<i class="bi bi-trash3" aria-hidden="true"></i>';
    deleteBtn.classList.toggle("btn-danger", confirming);
    deleteBtn.classList.toggle("btn-outline-danger", !confirming);
  }

  setDeleteConfirmation(false);
  deleteBtn.onclick = () => {
    if (confirmDelete) {
      const index = note.sections.indexOf(section);
      if (index < 0) return;
      deletedSection = { note, section, index };
      note.sections.splice(index, 1);
      save();
      render();
      announce("Section deleted. Undo is available.");
      sectionUndo.focus();
      return;
    }

    setDeleteConfirmation(true);
    setTimeout(() => setDeleteConfirmation(false), 2000);
  };
  const collapseBtn = document.createElement("button");
  collapseBtn.className = "btn btn-outline-light btn-sm icon-btn section-collapse-btn";
  collapseBtn.title = section.collapsed ? "Expand" : "Collapse";
  collapseBtn.setAttribute("aria-label", section.collapsed ? "Expand section" : "Collapse section");
  collapseBtn.setAttribute("aria-expanded", String(!section.collapsed));

  const icon = document.createElement("i");
  icon.className = section.collapsed ? "bi bi-chevron-down" : "bi bi-chevron-up";
  collapseBtn.appendChild(icon);

  collapseBtn.onclick = () => {
    section.collapsed = !section.collapsed;
    animateSectionContent(content, section.collapsed);
    icon.className = section.collapsed ? "bi bi-chevron-down" : "bi bi-chevron-up";
    collapseBtn.title = section.collapsed ? "Expand" : "Collapse";
    collapseBtn.setAttribute("aria-label", section.collapsed ? "Expand section" : "Collapse section");
    collapseBtn.setAttribute("aria-expanded", String(!section.collapsed));
    save();
  };

  actions.append(collapseBtn, deleteBtn);
  const headerLeft = document.createElement("div");
  headerLeft.className = "section-heading d-flex align-items-center gap-2";
  headerLeft.append(sectionCheckBtn, title, titleInput);
  header.append(headerLeft, actions, openBtn);

  const content = document.createElement("div");
  content.className = "note-content";
  content.contentEditable = false;
  content.style.display = section.collapsed ? "none" : "block";
  const preview = document.createElement("div");
  preview.className = "note-content section-preview";
  const openHint = document.createElement("span");
  openHint.className = "section-preview-hint";
  openHint.textContent = "Open";
  openHint.setAttribute("aria-hidden", "true");
  let accent = 0;
  for (const character of section.id) accent = (accent * 31 + character.codePointAt(0)) >>> 0;
  sec.dataset.accent = String(accent % 5);

  const renderSectionContent = () => {
    const fullMarkup = renderMarkdown(section.content);
    const previewText = section.content.replace(/^(?:[^\S\r\n]*\r?\n)+/, "");
    content.innerHTML = fullMarkup;
    preview.innerHTML = previewText === section.content ? fullMarkup : renderMarkdown(previewText);
    updatePreviewFade(preview);
  };
  renderSectionContent();

  const editorHistory = [];
  let editorHistoryIndex = -1;
  const resetEditorHistory = (value) => {
    editorHistory.length = 0;
    editorHistory.push(value);
    editorHistoryIndex = 0;
  };
  const recordEditorState = (value) => {
    if (editorHistory[editorHistoryIndex] === value) return;
    editorHistory.splice(editorHistoryIndex + 1);
    editorHistory.push(value);
    if (editorHistory.length > 100) editorHistory.shift();
    editorHistoryIndex = editorHistory.length - 1;
  };
  const undoEditorChange = () => {
    if (editorHistoryIndex <= 0) return;
    editorHistoryIndex -= 1;
    content.innerText = editorHistory[editorHistoryIndex];
    section.content = content.innerText;
    scheduleContentSave();
    selectEditorText(content, content.innerText.length, content.innerText.length);
  };


  const enterEditMode = (e) => {
    if (content.contentEditable === "true") return;
    if (e && e.target.closest("a[href]")) return;
    const selection = window.getSelection();
    if (e && selection && !selection.isCollapsed &&
        content.contains(selection.anchorNode) && content.contains(selection.focusNode)) return;
    const scrollTop = detailContainer.scrollTop;
    section.content = normalizeAdjacentLinkLines(section.content);
    content.innerText = section.content;
    resetEditorHistory(section.content);
    content.contentEditable = true;
    content.focus({ preventScroll: true });
    const range = e && document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (range) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
    detailContainer.scrollTop = scrollTop;
    requestAnimationFrame(() => { detailContainer.scrollTop = scrollTop; });
  };

  content.addEventListener("click", (event) => {
    if (viewMode !== "live" || openSectionPane?.content === content) enterEditMode(event);
  });
  sec.addEventListener("click", (event) => {
    if (viewMode !== "live" || event.defaultPrevented ||
        event.target.closest("button, input, a[href], [contenteditable='true']")) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(sec, true)) return;
    showSectionPane(sec, header, title, content, enterEditMode);
  });

  content.oninput = () => {
    section.content = content.innerText;
    recordEditorState(section.content);
    scheduleContentSave();
  };

  content.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undoEditorChange();
    }
  });

  content.addEventListener("paste", (e) => {
    e.preventDefault();
    const html = e.clipboardData.getData("text/html");
    const plain = e.clipboardData.getData("text/plain");

    if (plain.length > MAX_PASTE_LENGTH || html.length > MAX_PASTE_LENGTH) {
      alert(`Paste is limited to ${MAX_PASTE_LENGTH.toLocaleString()} characters.`);
      return;
    }

    // Multiline clipboard text already carries the source's line boundaries.
    // HTML block conversion can add breaks around links and nested containers.
    if (/[\r\n]/.test(plain)) {
      const text = plain.replace(/\r\n?/g, "\n").replace(/[\t \u00a0]+$/gm, "");
      document.execCommand("insertText", false, text);
      section.content = content.innerText;
      recordEditorState(section.content);
      save();
      return;
    }

    if (html) {
      const tmp = new DOMParser().parseFromString(html, "text/html");
      const anchors = tmp.querySelectorAll("a[href]");
      if (anchors.length > 0) {
        const text = clipboardHtmlToMarkdown(html);
        document.execCommand("insertText", false, text);
        section.content = content.innerText;
        save();
        return;
      }
    }

    const pastedText = plain.trim();
    const pastedUrl = /^https?:\/\/\S+$/.test(pastedText) ? normalizeHttpUrl(pastedText) : null;
    if (pastedUrl) {
      document.execCommand("insertText", false, pastedUrl);
      section.content = content.innerText;
      save();

      fetch(pastedUrl, { credentials: "omit", referrerPolicy: "no-referrer" })
        .then(r => r.text())
        .then(pageHtml => {
          const title = new DOMParser().parseFromString(pageHtml, "text/html").title.trim().replace(/\s+/g, " ");
          if (title && title !== pastedUrl) {
            section.content = section.content.replace(pastedUrl, `[${title}](${pastedUrl})`);
            save();
          }
        })
        .catch(() => {});
      return;
    }

    document.execCommand("insertText", false, plain);
    section.content = content.innerText;
    save();
  });

  const editContentLink = (oldText, href) => {
    editLink(oldText, href,
      () => section.content,
      (v) => { section.content = v; },
      renderSectionContent
    );
  };
  attachLinkTooltip(content, editContentLink);
  attachLinkTooltip(preview, editContentLink);

  content.onblur = () => {
    content.contentEditable = false;
    section.content = content.innerText.replace(/[\n\r]+$/, "");
    flushContentSave();
    renderSectionContent();
  };

  sec.append(header, preview, openHint, content);
  container.appendChild(sec);
  previewResizeObserver.observe(preview);
}

/* -------- BUTTONS -------- */
const searchBtn = document.getElementById("searchBtn");
const searchBar = document.getElementById("searchBar");
const searchNotes = document.getElementById("searchNotes");
const sortBtn = document.getElementById("sortBtn");
const sortText = document.getElementById("sortText");
const menuToggle = document.getElementById("menuToggle");
const headerActions = document.getElementById("headerActions");
const quickActions = document.getElementById("quickActions");
const listHeader = quickActions.parentElement;
const listTitle = listHeader.querySelector(".app-title");
const listViewSwitch = listHeader.querySelector(".view-switch");
const helpBtn = document.getElementById("helpBtn");

function setMenuOpen(open) {
  headerActions.classList.toggle("menu-open", open);
  headerActions.inert = !open;
  menuToggle.setAttribute("aria-expanded", String(open));
  const label = open ? "Close settings" : "Open settings";
  menuToggle.setAttribute("aria-label", label);
  menuToggle.title = label;
  if (!open && headerActions.contains(searchBar) && searchBar.classList.contains("is-open")) setSearchOpen(false);
}

menuToggle.addEventListener("click", () => setMenuOpen(!headerActions.classList.contains("menu-open")));
document.addEventListener("click", (event) => {
  if (headerActions.classList.contains("menu-open") && !headerActions.contains(event.target) && !menuToggle.contains(event.target)) setMenuOpen(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && headerActions.classList.contains("menu-open") && !searchBar.classList.contains("is-open")) {
    setMenuOpen(false);
    menuToggle.focus();
  }
});
const handlePanelResize = () => {
  const width = panelLeft.clientWidth;
  const headerStyle = getComputedStyle(listHeader);
  const gap = parseFloat(headerStyle.columnGap);
  const actionGap = parseFloat(getComputedStyle(quickActions).columnGap);
  const titleEdge = listTitle.getBoundingClientRect().right;
  const switchWidth = listViewSwitch.getBoundingClientRect().width;
  const actionWidth = menuToggle.getBoundingClientRect().width;
  const rightEdge = listHeader.getBoundingClientRect().right - parseFloat(headerStyle.paddingRight);
  const availableForActions = rightEdge - titleEdge - switchWidth - 2 * gap;

  // Reserve space for the pill before deciding which actions can stay outside Settings.
  const searchInMenu = width < 280 || availableForActions < 2 * actionWidth + actionGap;
  const sortInMenu = searchInMenu || width < 360 ||
    availableForActions < 3 * actionWidth + 2 * actionGap;

  if (searchInMenu !== headerActions.contains(searchBtn)) {
    if (searchBar.classList.contains("is-open")) {
      resetSearch();
      render();
    }
    const target = searchInMenu ? headerActions : quickActions;
    const before = searchInMenu ? helpBtn : (quickActions.contains(sortBtn) ? sortBtn : menuToggle);
    if (searchInMenu) headerActions.insertBefore(searchBar, helpBtn);
    else listHeader.insertBefore(searchBar, headerActions);
    target.insertBefore(searchBtn, before);
  }
  if (sortInMenu !== headerActions.contains(sortBtn)) {
    const target = sortInMenu ? headerActions : quickActions;
    target.insertBefore(sortBtn, sortInMenu ? helpBtn : menuToggle);
  }

  const fitsSwitch = () => switchWidth <= quickActions.getBoundingClientRect().left - titleEdge - 2 * gap;
  quickActions.classList.remove("sort-compact");
  if (!sortInMenu && !fitsSwitch()) quickActions.classList.add("sort-compact");

  const switchInMenu = !fitsSwitch();
  if (switchInMenu !== headerActions.contains(listViewSwitch)) {
    const focusedOption = listViewSwitch.contains(document.activeElement) ? document.activeElement : null;
    if (switchInMenu) headerActions.prepend(listViewSwitch);
    else listTitle.parentElement.append(listViewSwitch);
    if (focusedOption) {
      const focusTarget = listViewSwitch.closest("[inert]") ? menuToggle : focusedOption;
      focusTarget.focus({ preventScroll: true });
    }
  }
};

// ResizeObserver is unavailable in some older Android WebViews. Keep the
// app functional there and use the window resize event as a fallback.
if (typeof ResizeObserver === "function") {
  const headerResizeObserver = new ResizeObserver(handlePanelResize);
  for (const element of [panelLeft, listTitle, listViewSwitch, quickActions]) {
    headerResizeObserver.observe(element);
  }
} else {
  window.addEventListener("resize", handlePanelResize);
}
handlePanelResize();

function updateSortButton() {
  const label = { manual: "Manual", date: "Date", priority: "Priority" }[noteSortMode];
  sortText.textContent = label;
  sortBtn.title = `Sort notes: ${label}`;
  sortBtn.setAttribute("aria-label", `Sort notes: ${label}. Click to change.`);
  handlePanelResize();
}

function resetSearch() {
  searchBtn.setAttribute("aria-expanded", "false");
  searchBar.classList.remove("is-open");
  searchBar.setAttribute("aria-hidden", "true");
  searchNotes.disabled = true;
  noteSearchQuery = "";
  searchNotes.value = "";
}

function setSearchOpen(open) {
  if (open) {
    searchBtn.setAttribute("aria-expanded", "true");
    searchBar.classList.add("is-open");
    searchBar.setAttribute("aria-hidden", "false");
    searchNotes.disabled = false;
    searchNotes.focus({ preventScroll: true });
  } else {
    resetSearch();
    render();
  }
}

searchBtn.onclick = () => setSearchOpen(!searchBar.classList.contains("is-open"));

sortBtn.onclick = () => {
  const currentIndex = NOTE_SORT_MODES.indexOf(noteSortMode);
  setNoteSortMode(NOTE_SORT_MODES[(currentIndex + 1) % NOTE_SORT_MODES.length]);
  updateSortButton();
  render();
  announce(`Incomplete notes sorted by ${noteSortMode}.`);
};

updateSortButton();

searchNotes.addEventListener("input", () => {
  noteSearchQuery = searchNotes.value;
  render();
});

searchNotes.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  setSearchOpen(false);
  searchBtn.focus();
});

const addNoteInput = document.getElementById("addNoteInput");

function createNoteFromInput() {
  const title = addNoteInput.value.trim();
  if (!title) {
    addNoteInput.focus();
    return;
  }

  const newNote = {
    id: uid(),
    title,
    sections: [],
    priority: "high",
    completed: false,
    createdAt: Date.now()
  };

  notes.unshift(newNote);
  save();
  addNoteInput.value = "";
  resetSearch();
  setCurrentNoteId(newNote.id);
  render();
  detailContainer.scrollTop = 0;
  detailSections.querySelector(".first-section-action")?.focus({ preventScroll: true });
}

addNoteInput.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  createNoteFromInput();
});

document.getElementById("addNoteBtn").onclick = createNoteFromInput;

document.getElementById("closeDetail").onclick = () => {
  if (history.state?.noteOpen) {
    history.back();
  } else {
    setCurrentNoteId(null);
    render();
  }
};

window.addEventListener("popstate", () => {
  if (currentNoteId !== null) {
    setCurrentNoteId(null);
    render();
  }
});

function addSectionToCurrentNote() {
  const note = findNoteById(currentNoteId);
  if (!note) return;

  const newSection = {
    id: uid(),
    title: "New Section",
    content: "",
    collapsed: false,
    completed: false
  };

  note.sections.unshift(newSection);
  save();
  render();

  requestAnimationFrame(() => {
    const sectionEl = document.querySelector(
      `.note[data-section-id="${newSection.id}"]`
    );
    if (!sectionEl) return;
    sectionEl.querySelector(".section-title-edit")?.click();
  });
}

document.getElementById("addSectionBtn").onclick = addSectionToCurrentNote;

document.getElementById("importBtn").onclick = () => {
  document.getElementById("importNotes").click();
};

document.getElementById("importNotes").onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const { notes: importedNotes, panelSplit } = getImportData(JSON.parse(reader.result));
      if (!replaceNotesFromImport(notes, importedNotes, { onError: reportImportStorageError })) return;
      notes = importedNotes;
      storageErrorShown = false;
      if (panelSplit !== null) {
        setPanelWidth(panelSplit * panelLayoutWidth() / 100, true);
      }
      render();
    } catch (err) {
      if (err instanceof SyntaxError) {
        alert("Import failed: invalid JSON file.");
      } else {
        alert("Import failed: " + err.message);
      }
    } finally {
      e.target.value = "";
    }
  };

  reader.readAsText(file);
};

document.getElementById("exportNotes").onclick = () => {
  const width = panelLayoutWidth();
  const visibleWidth = Math.min(panelWidth, width - MIN_DETAIL_PANEL_WIDTH);
  const panelSplit = Math.min(80, Math.max(20, visibleWidth / width * 100));
  const exportData = { notes, panelSplit };

  const blob = new Blob(
    [JSON.stringify(exportData, null, 2)],
    { type: "application/json" }
  );

  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "all-notes.json";
  a.click();
};

document.getElementById("toggleAll").onclick = () => {
  const note = findNoteById(currentNoteId);
  if (!note || note.sections.length <= 1) return;

  const shouldCollapse = note.sections.some(s => !s.collapsed);
  const sectionContentById = new Map(
    Array.from(detailContainer.querySelectorAll(".note-content:not(.section-preview)"))
      .map((content) => [content.closest("[data-section-id]")?.dataset.sectionId, content])
  );

  note.sections.forEach((section) => {
    section.collapsed = shouldCollapse;
    const content = sectionContentById.get(section.id);
    if (content) animateSectionContent(content, shouldCollapse);
  });
  save();
  updateToggleAllUI(shouldCollapse);
  detailContainer.querySelectorAll(".section-collapse-btn").forEach((button) => {
    const icon = button.querySelector("i");
    if (icon) icon.className = shouldCollapse ? "bi bi-chevron-down" : "bi bi-chevron-up";
    button.title = shouldCollapse ? "Expand" : "Collapse";
    button.setAttribute("aria-label", shouldCollapse ? "Expand section" : "Collapse section");
    button.setAttribute("aria-expanded", String(!shouldCollapse));
  });
};

function updateToggleAllUI(collapsed) {
  toggleAllIcon.className = collapsed
    ? "bi bi-arrows-expand"
    : "bi bi-arrows-collapse";

  toggleAllText.innerText = collapsed ? "Expand" : "Collapse";
  document.getElementById("toggleAll").setAttribute(
    "aria-label", collapsed ? "Expand all sections" : "Collapse all sections"
  );
}

/* -------- SCROLL THUMB -------- */
const scrollTrack = document.getElementById("scrollTrack");

function updateScrollThumb() {
  const el = listContainer;
  if (!el || el.scrollHeight <= el.clientHeight) {
    scrollThumb.classList.remove("visible");
    scrollTrack.classList.remove("visible");
    return;
  }
  const thumbSize = 75;
  const trackTop = el.offsetTop;
  const trackHeight = el.clientHeight;

  if (trackHeight <= thumbSize) {
    scrollThumb.classList.remove("visible");
    scrollTrack.classList.remove("visible");
    return;
  }

  scrollTrack.classList.add("visible");
  scrollTrack.style.top = trackTop + "px";
  scrollTrack.style.height = trackHeight + "px";

  scrollThumb.classList.add("visible");
  const ratio = el.scrollTop / (el.scrollHeight - el.clientHeight);
  scrollThumb.style.top = (trackTop + ratio * (trackHeight - thumbSize)) + "px";
}

listContainer.addEventListener("scroll", updateScrollThumb);
window.addEventListener("resize", updateScrollThumb);

let isScrollDragging = false;
let scrollPointerId = null;
let scrollDragStartY = 0;
let scrollDragStartTop = 0;

scrollThumb.addEventListener("pointerdown", (e) => {
  if (e.button !== undefined && e.button !== 0) return;
  isScrollDragging = true;
  scrollPointerId = e.pointerId;
  scrollDragStartY = e.clientY;
  scrollDragStartTop = listContainer.scrollTop;
  scrollThumb.setPointerCapture(e.pointerId);
  document.body.style.cursor = "grabbing";
  document.body.style.userSelect = "none";
  e.preventDefault();
});

scrollThumb.addEventListener("pointermove", (e) => {
  if (!isScrollDragging || e.pointerId !== scrollPointerId) return;
  const el = listContainer;
  const thumbSize = 75;
  const dy = e.clientY - scrollDragStartY;
  const scrollRange = el.scrollHeight - el.clientHeight;
  const thumbRange = el.clientHeight - thumbSize;
  if (scrollRange <= 0 || thumbRange <= 0) return;
  el.scrollTop = scrollDragStartTop + dy * scrollRange / thumbRange;
});

function endScrollDrag(e) {
  if (!isScrollDragging || (e && e.pointerId !== scrollPointerId)) return;
  isScrollDragging = false;
  scrollPointerId = null;
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
}

scrollThumb.addEventListener("pointerup", endScrollDrag);
scrollThumb.addEventListener("pointercancel", endScrollDrag);
scrollThumb.addEventListener("lostpointercapture", endScrollDrag);

/* -------- PANEL RESIZE -------- */
let isDragging = false;
let resizePointerId = null;
const appWrapper = panelLeft.parentElement;
let panelWidth;

function panelLayoutWidth() {
  return window.matchMedia("(max-width: 768px)").matches
    ? DEFAULT_PANEL_WIDTH + MIN_DETAIL_PANEL_WIDTH
    : appWrapper.clientWidth;
}

function setPanelWidth(width, persist = false) {
  panelWidth = Number.isFinite(width)
    ? Math.max(MIN_LEFT_PANEL_WIDTH, Math.round(width))
    : DEFAULT_PANEL_WIDTH;
  appWrapper.style.setProperty("--notes-pane-width", `${panelWidth}px`);
  if (persist && !persistStoredString(PANEL_WIDTH_STORAGE_KEY, String(panelWidth))) {
    announce("The pane width could not be saved.");
  }
}

setPanelWidth(Number.parseFloat(loadStoredString(PANEL_WIDTH_STORAGE_KEY)));

resizeHandle.addEventListener("pointerdown", (e) => {
  if (e.button !== undefined && e.button !== 0) return;
  isDragging = true;
  resizePointerId = e.pointerId;
  resizeHandle.setPointerCapture(e.pointerId);
  document.body.style.cursor = "col-resize";
  document.body.style.userSelect = "none";
  e.preventDefault();
});

resizeHandle.addEventListener("pointermove", (e) => {
  if (!isDragging || e.pointerId !== resizePointerId) return;
  const rect = appWrapper.getBoundingClientRect();
  const width = Math.min(e.clientX - rect.left, rect.width - MIN_DETAIL_PANEL_WIDTH);
  panelLeft.style.transition = "none";
  panelRight.style.transition = "none";
  setPanelWidth(width);
});

function endPanelResize(e) {
  if (!isDragging || (e && e.pointerId !== resizePointerId)) return;
  isDragging = false;
  resizePointerId = null;
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
  panelLeft.style.transition = "";
  panelRight.style.transition = "";
  setPanelWidth(panelWidth, true);
}

resizeHandle.addEventListener("pointerup", endPanelResize);
resizeHandle.addEventListener("pointercancel", endPanelResize);
resizeHandle.addEventListener("lostpointercapture", endPanelResize);

/* -------- LINK EDIT MODAL -------- */
const linkModal        = document.getElementById("linkModal");
const linkDisplayInput = document.getElementById("linkDisplayInput");
const linkUrlInput     = document.getElementById("linkUrlInput");
const linkModalTitle   = document.getElementById("linkModalTitle");

function editLink(oldText, oldUrl, getContent, setContent, rerender) {
  linkModalTitle.textContent = "Edit link";
  document.getElementById("linkOk").textContent = "Update";
  linkDisplayInput.value = oldText;
  linkUrlInput.value = oldUrl;
  showModal(linkModal, linkDisplayInput);

  const finish = (confirmed) => {
    if (!confirmed) {
      hideModal(linkModal);
      document.removeEventListener("keydown", onKey);
      return;
    }

    const newText = linkDisplayInput.value.trim() || oldUrl;
    const newUrl = normalizeHttpUrl(linkUrlInput.value.trim() || oldUrl);
    if (!newUrl) {
      alert("Links must use an http:// or https:// URL.");
      return;
    }
    hideModal(linkModal);
    document.removeEventListener("keydown", onKey);
    const oldMd   = oldText === oldUrl ? oldUrl : `[${oldText}](${oldUrl})`;
    const newMd   = newText === newUrl ? newUrl : `[${newText}](${newUrl})`;
    setContent(getContent().replace(oldMd, newMd));
    save();
    rerender();
  };

  const onKey = (e) => {
    if (e.key === "Enter")  { e.preventDefault(); finish(true); }
    if (e.key === "Escape") { e.preventDefault(); finish(false); }
  };

  document.addEventListener("keydown", onKey);
  document.getElementById("linkOk").onclick     = () => finish(true);
  document.getElementById("linkCancel").onclick = () => finish(false);
  linkModal.onclick = (e) => { if (e.target === linkModal) finish(false); };
}

/* -------- LINK HOVER TOOLTIP -------- */
const linkHoverTooltip = document.getElementById("linkHoverTooltip");
let hideTooltipTimer;

linkHoverTooltip.addEventListener("mouseenter", () => clearTimeout(hideTooltipTimer));
linkHoverTooltip.addEventListener("mouseleave", () => {
  hideTooltipTimer = setTimeout(() => { linkHoverTooltip.style.display = "none"; }, 200);
});

function showLinkTooltip(element, target, editCb) {
  if (element.contentEditable === "true") return;
  const a = target.closest("a[href]");
  const href = a && normalizeHttpUrl(a.getAttribute("href"));
  if (!a || !href) return;
  clearTimeout(hideTooltipTimer);

  document.getElementById("linkHoverUrl").textContent = href;
  linkHoverTooltip.style.display = "flex";

  const rect = a.getBoundingClientRect();
  const tooltipRect = linkHoverTooltip.getBoundingClientRect();
  const viewportMargin = 8;
  let left = rect.right + viewportMargin;
  let top = rect.top + (rect.height - tooltipRect.height) / 2;

  if (left + tooltipRect.width > window.innerWidth - viewportMargin) {
    left = rect.left - tooltipRect.width - viewportMargin;
  }
  if (left < viewportMargin) {
    left = Math.max(viewportMargin, Math.min(
      rect.left,
      window.innerWidth - tooltipRect.width - viewportMargin
    ));
    top = rect.top - tooltipRect.height - viewportMargin;
  }

  top = Math.max(
    viewportMargin,
    Math.min(top, window.innerHeight - tooltipRect.height - viewportMargin)
  );
  linkHoverTooltip.style.left = `${Math.round(left)}px`;
  linkHoverTooltip.style.top = `${Math.round(top)}px`;

  document.getElementById("linkHoverOpen").onclick = (ev) => {
    ev.stopPropagation();
    window.open(href, "_blank", "noopener noreferrer");
    linkHoverTooltip.style.display = "none";
  };

  document.getElementById("linkHoverEdit").onclick = (ev) => {
    ev.stopPropagation();
    linkHoverTooltip.style.display = "none";
    editCb(a.innerText.trim(), href);
  };
}

function attachLinkTooltip(element, editCb) {
  element.addEventListener("mouseover", (e) => showLinkTooltip(element, e.target, editCb));
  element.addEventListener("focusin", (e) => showLinkTooltip(element, e.target, editCb));

  element.addEventListener("mouseleave", () => {
    hideTooltipTimer = setTimeout(() => { linkHoverTooltip.style.display = "none"; }, 200);
  });
}

/* -------- HELP -------- */
const helpModal = document.getElementById("helpModal");
let activeModal = null;
let modalReturnFocus = null;

function getModalFocusables(modal) {
  return Array.from(modal.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((element) => element.getClientRects().length > 0);
}

function showModal(modal, initialFocus) {
  modalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  activeModal = modal;
  modal.style.display = "flex";
  requestAnimationFrame(() => (initialFocus || getModalFocusables(modal)[0])?.focus());
}

function hideModal(modal) {
  if (activeModal === modal) activeModal = null;
  modal.style.display = "none";
  const returnFocus = modalReturnFocus;
  modalReturnFocus = null;
  returnFocus?.focus();
}

document.addEventListener("keydown", (e) => {
  if (!activeModal || e.key !== "Tab") return;
  const focusables = getModalFocusables(activeModal);
  if (focusables.length === 0) {
    e.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
});

const helpClose = document.getElementById("helpClose");
const closeHelp = () => hideModal(helpModal);
document.getElementById("helpBtn").onclick = () => showModal(helpModal, helpClose);
helpClose.onclick = closeHelp;
helpModal.addEventListener("click", (e) => { if (e.target === helpModal) closeHelp(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && activeModal === helpModal) closeHelp();
});

/* -------- DETAIL TITLE -------- */
function editDetailHeading() {
  const note = findNoteById(currentNoteId);
  if (!note || !detailTitleInput.hidden) return;

  detailTitleInput.value = note.title;
  detailHeadingElement.hidden = true;
  editNoteTitleBtn.hidden = true;
  detailTitleInput.hidden = false;
  detailTitleInput.focus();
  detailTitleInput.select();

  function finish(commit, restoreFocus) {
    detailTitleInput.removeEventListener("keydown", onKeyDown);
    detailTitleInput.removeEventListener("blur", onBlur);

    const nextTitle = detailTitleInput.value.trim();
    if (commit && nextTitle && nextTitle !== note.title) {
      const oldTitle = note.title;
      note.title = nextTitle;
      save();
      const card = listContainer.querySelector(".note-active");
      const title = card?.querySelector(".note-title");
      if (title) {
        title.innerHTML = renderLinks(nextTitle);
        const label = card.getAttribute("aria-label");
        card.setAttribute("aria-label", nextTitle + label.slice(oldTitle.length));
      }
      announce("Note title updated.");
    }

    detailTitleInput.hidden = true;
    detailHeadingElement.innerHTML = renderLinks(note.title);
    detailHeadingElement.hidden = false;
    editNoteTitleBtn.hidden = false;
    if (restoreFocus) editNoteTitleBtn.focus();
  }

  function onKeyDown(event) {
    if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    finish(event.key === "Enter", true);
  }

  function onBlur() {
    finish(true, false);
  }

  detailTitleInput.addEventListener("keydown", onKeyDown);
  detailTitleInput.addEventListener("blur", onBlur);
}

editNoteTitleBtn.addEventListener("click", editDetailHeading);
detailHeadingElement.addEventListener("click", (event) => {
  if (!event.target.closest("a[href]") && window.getSelection()?.isCollapsed) {
    editDetailHeading();
  }
});

attachLinkTooltip(detailHeadingElement, (oldText, href) => {
  const note = findNoteById(currentNoteId);
  if (!note) return;
  editLink(oldText, href,
    () => note.title,
    (v) => { note.title = v; },
    () => { detailHeadingElement.innerHTML = renderLinks(note.title); }
  );
});

const themeSelect = document.getElementById("themeSelect");
const gradientSelect = document.getElementById("gradientSelect");
const gradientColors = document.getElementById("gradientColors");
const systemTheme = window.matchMedia("(prefers-color-scheme: light)");

function loadAppearanceChoice(select, key) {
  const stored = loadStoredString(key);
  if (Array.from(select.options).some(option => option.value === stored)) select.value = stored;
}

function applyTheme() {
  const light = themeSelect.value === "light" || (themeSelect.value === "system" && systemTheme.matches);
  document.body.classList.toggle("light-theme", light);
}

function applyGradient() {
  document.body.dataset.gradient = gradientSelect.value;
  gradientColors.hidden = gradientSelect.value !== "custom";
}

loadAppearanceChoice(themeSelect, "theme");
loadAppearanceChoice(gradientSelect, "notes-background-gradient");
applyTheme();
applyGradient();

themeSelect.addEventListener("change", () => {
  applyTheme();
  persistStoredString("theme", themeSelect.value);
});
systemTheme.addEventListener("change", applyTheme);

gradientSelect.addEventListener("change", () => {
  applyGradient();
  persistStoredString("notes-background-gradient", gradientSelect.value);
});

for (const [id, edge] of [["gradientStart", "start"], ["gradientEnd", "end"]]) {
  const input = document.getElementById(id);
  const key = `notes-gradient-${edge}`;
  const savedColor = loadStoredString(key);
  if (/^#[0-9a-f]{6}$/i.test(savedColor ?? "")) input.value = savedColor;
  const applyColor = () => document.body.style.setProperty(`--custom-gradient-${edge}`, input.value);
  applyColor();
  input.addEventListener("input", applyColor);
  input.addEventListener("change", () => {
    applyColor();
    persistStoredString(key, input.value);
  });
}

const BLUR_STORAGE_KEY = "notes-backdrop-blur";
const blurToggle = document.getElementById("blurToggle");
const blurStatus = document.getElementById("blurStatus");

function applyBlur(enabled) {
  document.body.dataset.blur = enabled ? "on" : "off";
  blurToggle.setAttribute("aria-checked", String(enabled));
  blurStatus.textContent = enabled ? "On" : "Off";
}

applyBlur(loadStoredString(BLUR_STORAGE_KEY) !== "off");
blurToggle.addEventListener("click", () => {
  const enabled = blurToggle.getAttribute("aria-checked") !== "true";
  applyBlur(enabled);
  persistStoredString(BLUR_STORAGE_KEY, enabled ? "on" : "off");
});

/* -------- INIT -------- */
render();

let deferredPrompt = null;
const installBanner = document.getElementById("installBanner");

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  installBanner?.classList.remove("d-none");
});

document.getElementById("installBtn")?.addEventListener("click", async () => {
  if (!deferredPrompt) return;

  deferredPrompt.prompt();
  await deferredPrompt.userChoice;

  deferredPrompt = null;
  installBanner.classList.add("d-none");
});

document.getElementById("dismissInstall")?.addEventListener("click", () => {
  installBanner.classList.add("d-none");
  deferredPrompt = null;
});
