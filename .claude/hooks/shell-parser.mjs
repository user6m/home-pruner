// シェルのコマンドを単語の並びに分ける。文書やコミットメッセージに禁止操作の名前が出てくるだけで止めないために使う。

export const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);

/**
 * コマンドを、引用符を外した単語の並びに分ける。$( ) や ` `、シェルに渡す heredoc の中身も別のコマンドとして返す。
 * 読みきれなければ例外を投げる (分け方がずれたまま続けると、後ろのコマンドを見落とすため)。
 */
export function parse(source) {
	const commands = [];
	new Parser(source.replace(/\\\r?\n/g, " "), commands).run(0, null);
	return commands;
}

/** パス、拡張子、版の指定を外したプログラム名 (npx pnpm@10.29.3 → pnpm) */
export function name(word) {
	return word
		.split(/[\\/]/)
		.pop()
		.replace(/(?<=.)@.*$/, "")
		.replace(/\.(exe|cmd)$/i, "");
}

class Parser {
	constructor(text, commands) {
		this.text = text;
		this.commands = commands;
	}

	/** start から読み、close (閉じ括弧など) の次の位置を返す。close が null なら最後まで読む */
	run(start, close) {
		const { text, commands } = this;
		let i = start;
		let words = [];
		let word = null;
		let skipWord = false;
		let heredocs = [];
		let lineStart = commands.length;
		const append = (part) => {
			word = (word ?? "") + part;
		};
		const endWord = () => {
			if (word !== null && !skipWord) words.push(word);
			if (word !== null) skipWord = false;
			word = null;
		};
		const endCommand = () => {
			endWord();
			skipWord = false;
			if (words.length > 0) commands.push(words);
			words = [];
		};
		const nested = (from, end) => {
			const next = this.run(from, end);
			append(text.slice(i, next));
			i = next;
		};

		while (i < text.length) {
			const char = text[i];
			if (char === close) {
				if (heredocs.length > 0) throw new Error("heredoc が閉じていない");
				endCommand();
				return i + 1;
			}
			if (char === "'") {
				const end = text.indexOf("'", i + 1);
				if (end === -1) throw new Error("引用符が閉じていない");
				append(text.slice(i + 1, end));
				i = end + 1;
			} else if (char === '"') {
				append("");
				i = this.doubleQuoted(i + 1, append);
			} else if (text.startsWith("$((", i) || text.startsWith("((", i)) {
				const end = text.indexOf("))", i);
				if (end === -1) throw new Error("計算式が閉じていない");
				append(text.slice(i, end + 2));
				i = end + 2;
			} else if (/^(\$|<|>)\(/.test(text.slice(i, i + 2))) {
				nested(i + 2, ")");
			} else if (char === "`") {
				nested(i + 1, "`");
			} else if (char === "(") {
				endCommand();
				i = this.run(i + 1, ")");
			} else if (char === "\\") {
				append(text[i + 1] ?? "");
				i += 2;
			} else if (char === "#" && word === null) {
				while (i < text.length && text[i] !== "\n") i++;
			} else if (
				/^<<-?(?!<)/.test(text.slice(i, i + 3)) &&
				text[i + 2] !== "<"
			) {
				endWord();
				const [all, quoted, bare] = text
					.slice(i)
					.match(/^<<-?[ \t]*(?:(["'].*?["'])|([^\s;&|<>()]+))/) ?? [""];
				if (!all) throw new Error("heredoc の区切りを読めない");
				heredocs.push(quoted?.slice(1, -1) ?? bare.replace(/\\/g, ""));
				i += all.length;
			} else if (char === "<" || char === ">") {
				// 2>&1 の 2 は引数ではなく、リダイレクトの一部
				if (/^\d+$/.test(word ?? "")) word = null;
				endWord();
				i += text.slice(i).match(/^[<>]+[&|]?/)[0].length;
				skipWord = true;
			} else if (
				char === "\n" ||
				char === ";" ||
				char === "&" ||
				char === "|"
			) {
				endCommand();
				i++;
				if (char !== "\n") continue;
				const line = commands.slice(lineStart);
				const runs = line.some((c) => c.some((w) => SHELLS.has(name(w))));
				for (const delimiter of heredocs) i = this.heredoc(i, delimiter, runs);
				heredocs = [];
				lineStart = commands.length;
			} else if (/\s/.test(char)) {
				endWord();
				i++;
			} else {
				append(char);
				i++;
			}
		}
		if (close !== null) throw new Error("括弧が閉じていない");
		if (heredocs.length > 0) throw new Error("heredoc が閉じていない");
		endCommand();
		return i;
	}

	doubleQuoted(start, append) {
		const { text } = this;
		let i = start;
		while (i < text.length) {
			if (text[i] === '"') return i + 1;
			if (text[i] === "\\") {
				append(text[i + 1] ?? "");
				i += 2;
			} else if (text.startsWith("$(", i) && text[i + 2] !== "(") {
				const next = this.run(i + 2, ")");
				append(text.slice(i, next));
				i = next;
			} else if (text[i] === "`") {
				const next = this.run(i + 1, "`");
				append(text.slice(i, next));
				i = next;
			} else {
				append(text[i]);
				i++;
			}
		}
		throw new Error("引用符が閉じていない");
	}

	heredoc(start, delimiter, runs) {
		const lines = this.text.slice(start).split("\n");
		const last = lines.findIndex((line) => line.trim() === delimiter);
		if (last === -1) throw new Error("heredoc が閉じていない");
		const body = lines.slice(0, last).join("\n");
		if (runs) this.commands.push(...parse(body));
		return Math.min(
			start + lines.slice(0, last + 1).join("\n").length + 1,
			this.text.length,
		);
	}
}
