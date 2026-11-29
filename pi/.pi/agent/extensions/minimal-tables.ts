/**
 * Renders Markdown tables as compact, width-aware styled tables in assistant messages.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

type Alignment = "left" | "center" | "right";

type TableStyles = {
	header: (text: string) => string;
	headerRule: (text: string) => string;
	body: (text: string) => string;
	rowRule: (text: string) => string;
};

function splitTableRow(line: string): string[] | undefined {
	const source = line.trim();
	if (!source.includes("|")) return undefined;

	const cells: string[] = [];
	let cell = "";
	let sawSeparator = false;
	let codeFenceLength = 0;

	for (let index = 0; index < source.length; index++) {
		const character = source[index]!;

		if (character === "\\" && index + 1 < source.length) {
			const next = source[index + 1]!;
			cell += next === "|" ? "|" : character + next;
			index++;
			continue;
		}

		if (character === "`") {
			let runLength = 1;
			while (source[index + runLength] === "`") runLength++;
			cell += "`".repeat(runLength);
			if (codeFenceLength === 0) codeFenceLength = runLength;
			else if (codeFenceLength === runLength) codeFenceLength = 0;
			index += runLength - 1;
			continue;
		}

		if (character === "|" && codeFenceLength === 0) {
			cells.push(cell.trim());
			cell = "";
			sawSeparator = true;
			continue;
		}

		cell += character;
	}

	cells.push(cell.trim());
	if (!sawSeparator) return undefined;
	if (source.startsWith("|")) cells.shift();
	if (source.endsWith("|")) cells.pop();
	return cells;
}

function parseAlignment(cell: string): Alignment | undefined {
	const marker = cell.replace(/\s/g, "");
	if (!/^:?-{3,}:?$/.test(marker)) return undefined;
	if (marker.startsWith(":") && marker.endsWith(":")) return "center";
	if (marker.endsWith(":")) return "right";
	return "left";
}

function toPlainText(markdown: string): string {
	return markdown
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/(\*\*|__)(.*?)\1/g, "$2")
		.replace(/~~(.*?)~~/g, "$1")
		.replace(/<br\s*\/?\s*>/gi, " ")
		.replace(/<[^>]+>/g, "")
		.replace(/\\([\\`*_[\]{}()#+.!|>-])/g, "$1")
		.trim();
}

function allocateWidths(rows: string[][], availableWidth: number, columnCount: number): number[] | undefined {
	const gapWidth = Math.max(0, columnCount - 1) * 3;
	const availableForCells = availableWidth - gapWidth;
	if (availableForCells < columnCount) return undefined;

	const naturalWidths = new Array<number>(columnCount).fill(1);
	for (const row of rows) {
		for (let column = 0; column < columnCount; column++) {
			naturalWidths[column] = Math.max(naturalWidths[column]!, visibleWidth(row[column] ?? ""));
		}
	}

	if (naturalWidths.reduce((sum, width) => sum + width, 0) <= availableForCells) return naturalWidths;

	const widths = new Array<number>(columnCount).fill(1);
	let remaining = availableForCells - columnCount;
	while (remaining > 0) {
		let grew = false;
		for (let column = 0; column < columnCount && remaining > 0; column++) {
			if (widths[column]! < naturalWidths[column]!) {
				widths[column]++;
				remaining--;
				grew = true;
			}
		}
		if (!grew) break;
	}

	return widths;
}

function align(text: string, width: number, alignment: Alignment): string {
	const padding = Math.max(0, width - visibleWidth(text));
	if (alignment === "right") return " ".repeat(padding) + text;
	if (alignment === "center") {
		const left = Math.floor(padding / 2);
		return " ".repeat(left) + text + " ".repeat(padding - left);
	}
	return text + " ".repeat(padding);
}

function renderRow(cells: string[], widths: number[], alignments: Alignment[]): string[] {
	const wrappedCells = widths.map((width, column) => {
		const lines = wrapTextWithAnsi(cells[column] ?? "", width);
		return lines.length > 0 ? lines : [""];
	});
	const height = Math.max(...wrappedCells.map((lines) => lines.length));
	const lines: string[] = [];

	for (let row = 0; row < height; row++) {
		const parts = widths.map((width, column) =>
			align(wrappedCells[column]![row] ?? "", width, alignments[column] ?? "left"),
		);
		lines.push(parts.join("   "));
	}

	return lines;
}

function renderTable(
	header: string[],
	rows: string[][],
	alignments: Alignment[],
	availableWidth: number,
	styles: TableStyles,
): string[] | undefined {
	const plainHeader = header.map(toPlainText);
	const plainRows = rows.map((row) => header.map((_, column) => toPlainText(row[column] ?? "")));
	const widths = allocateWidths([plainHeader, ...plainRows], availableWidth, header.length);
	if (!widths) return undefined;

	const tableWidth = widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * 3;
	const output = renderRow(plainHeader, widths, alignments).map(styles.header);
	output.push(styles.headerRule("━".repeat(tableWidth)));

	for (let row = 0; row < plainRows.length; row++) {
		output.push(...renderRow(plainRows[row]!, widths, alignments).map(styles.body));
		if (row < plainRows.length - 1) output.push(styles.rowRule("─".repeat(tableWidth)));
	}

	return output;
}

function transformTables(markdown: string, availableWidth: number, styles: TableStyles): string {
	const lines = markdown.split("\n");
	const output: string[] = [];
	let fence: { character: string; length: number } | undefined;

	for (let index = 0; index < lines.length; index++) {
		const line = lines[index]!;
		const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			if (!fence) fence = { character: marker[0]!, length: marker.length };
			else if (marker[0] === fence.character && marker.length >= fence.length) fence = undefined;
			output.push(line);
			continue;
		}

		if (fence || index + 1 >= lines.length) {
			output.push(line);
			continue;
		}

		const header = splitTableRow(line);
		const separator = splitTableRow(lines[index + 1]!);
		if (!header || !separator || header.length === 0 || separator.length !== header.length) {
			output.push(line);
			continue;
		}

		const alignments = separator.map(parseAlignment);
		if (alignments.some((alignment) => alignment === undefined)) {
			output.push(line);
			continue;
		}

		const rows: string[][] = [];
		let end = index + 2;
		while (end < lines.length) {
			const row = splitTableRow(lines[end]!);
			if (!row || row.length > header.length) break;
			while (row.length < header.length) row.push("");
			rows.push(row);
			end++;
		}

		const rendered = renderTable(header, rows, alignments as Alignment[], availableWidth, styles);
		if (!rendered) {
			output.push(line);
			continue;
		}

		output.push(...rendered.map((renderedLine) => `${renderedLine}  `));
		index = end - 1;
	}

	return output.join("\n");
}

export default function (pi: ExtensionAPI) {
	let activeContext: ExtensionContext | undefined;

	pi.on("session_start", (_event, ctx) => {
		activeContext = ctx;
	});

	pi.on("session_shutdown", () => {
		activeContext = undefined;
	});

	pi.registerMarkdownTransformer((markdown, context) => {
		if (context.messageType !== "assistant") return markdown;

		const theme = activeContext?.ui.theme;
		const styles: TableStyles = theme
			? {
				header: (text) => theme.bold(theme.fg("accent", text)),
				headerRule: (text) => theme.fg("borderAccent", text),
				body: (text) => theme.fg("text", text),
				rowRule: (text) => theme.fg("borderMuted", text),
			}
			: {
				header: (text) => `\x1b[1m${text}\x1b[22m`,
				headerRule: (text) => text,
				body: (text) => text,
				rowRule: (text) => text,
			};

		return transformTables(markdown, context.availableWidth, styles);
	});
}
