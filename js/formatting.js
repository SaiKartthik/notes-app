const SAFE_URL_PROTOCOLS = new Set(["http:", "https:"]);

export function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function normalizeHttpUrl(value) {
  try {
    const rawUrl = String(value).trim().replace(/&amp;/g, "&");
    const url = new URL(rawUrl);
    return SAFE_URL_PROTOCOLS.has(url.protocol) && !url.username && !url.password ? rawUrl : null;
  } catch {
    return null;
  }
}

function safeLink(label, url) {
  const safeUrl = normalizeHttpUrl(url);
  return safeUrl
    ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : label;
}

function replaceMarkdownLinks(text, stash) {
  let output = "";
  let cursor = 0;

  while (cursor < text.length) {
    const labelStart = text.indexOf("[", cursor);
    if (labelStart === -1) return output + text.slice(cursor);
    output += text.slice(cursor, labelStart);

    let depth = 0;
    let labelEnd = -1;
    for (let index = labelStart; index < text.length; index += 1) {
      if (text[index] === "[") depth += 1;
      if (text[index] === "]") {
        depth -= 1;
        if (depth === 0) {
          labelEnd = index;
          break;
        }
      }
    }

    if (labelEnd === -1 || text[labelEnd + 1] !== "(") {
      output += "[";
      cursor = labelStart + 1;
      continue;
    }

    const urlStart = labelEnd + 2;
    depth = 1;
    let urlEnd = -1;
    for (let index = urlStart; index < text.length; index += 1) {
      if (text[index] === "(") depth += 1;
      if (text[index] === ")") {
        depth -= 1;
        if (depth === 0) {
          urlEnd = index;
          break;
        }
      }
    }

    if (urlEnd === -1 || urlEnd === urlStart) {
      output += "[";
      cursor = labelStart + 1;
      continue;
    }

    output += stash(safeLink(text.slice(labelStart + 1, labelEnd), text.slice(urlStart, urlEnd)));
    cursor = urlEnd + 1;
  }

  return output;
}

function trimTrailingUrlPunctuation(url) {
  let result = url;
  while (/[.,!?;:]$/.test(result)) result = result.slice(0, -1);
  while (result.endsWith(")") && (result.match(/\(/g)?.length || 0) < (result.match(/\)/g)?.length || 0)) {
    result = result.slice(0, -1);
  }
  while (result.endsWith("]") && (result.match(/\[/g)?.length || 0) < (result.match(/\]/g)?.length || 0)) {
    result = result.slice(0, -1);
  }
  return result;
}

function renderInline(text) {
  const tokens = [];
  const stash = (html) => {
    const token = `\uE000${tokens.length}\uE001`;
    tokens.push(html);
    return token;
  };

  let output = escapeHtml(text);
  output = replaceMarkdownLinks(output, stash);
  output = output.replace(/https?:\/\/[^\s<>"']+/g, (url) => {
    const safeUrl = trimTrailingUrlPunctuation(url);
    return stash(safeLink(safeUrl, safeUrl));
  });
  output = output.replace(/\*\*(.*?)\*\*/g, "<b>$1</b>");
  output = output.replace(/\*(.*?)\*/g, "<i>$1</i>");
  return output.replace(/\uE000(\d+)\uE001/g, (_, index) => tokens[Number(index)]);
}

export function renderLinks(text = "") {
  return renderInline(text);
}

export function renderMarkdown(text = "") {
  const source = String(text).replace(/\r\n?/g, "\n");
  if (source === "") return "";
  const lines = source.split("\n");
  const output = [];
  let paragraph = [];
  let listType = null;
  let listItems = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    output.push(paragraph.map(renderInline).join("<br>"));
    paragraph = [];
  };

  const flushList = () => {
    if (!listType) return;
    const tag = listType === "numbered" ? "ol" : "ul";
    const className = listType === "checklist" ? ' class="markdown-checklist"' : "";
    output.push(`<${tag}${className}>${listItems.join("")}</${tag}>`);
    listType = null;
    listItems = [];
  };

  const addListItem = (type, content, checked = false) => {
    flushParagraph();
    if (listType && listType !== type) flushList();
    listType = type;
    const checkbox = type === "checklist"
      ? `<input type="checkbox" disabled${checked ? " checked" : ""} aria-label="${checked ? "Completed" : "Incomplete"}"> `
      : "";
    listItems.push(`<li>${checkbox}${renderInline(content)}</li>`);
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (line.startsWith("```")) {
      flushParagraph();
      flushList();
      const codeLines = [];
      index += 1;
      while (index < lines.length && !lines[index].startsWith("```")) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index === lines.length) {
        paragraph.push(line, ...codeLines);
      } else {
        output.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      }
      continue;
    }

    const checklist = line.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (checklist) {
      addListItem("checklist", checklist[2], checklist[1].toLowerCase() === "x");
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (bullet) {
      addListItem("bullet", bullet[1]);
      continue;
    }

    const numbered = line.match(/^\d+\.\s+(.*)$/);
    if (numbered) {
      addListItem("numbered", numbered[1]);
      continue;
    }

    flushList();
    if (line.startsWith("### ")) {
      flushParagraph();
      output.push(`<h3>${renderInline(line.slice(4))}</h3>`);
    } else if (line.startsWith("## ")) {
      flushParagraph();
      output.push(`<h2>${renderInline(line.slice(3))}</h2>`);
    } else if (line.startsWith("# ")) {
      flushParagraph();
      output.push(`<h1>${renderInline(line.slice(2))}</h1>`);
    } else {
      paragraph.push(line);
    }
  }

  flushParagraph();
  flushList();
  return output.join("");
}
