/** 動かすのに要るものだけ。ここにない環境変数は、ビルド、テスト、試すコマンドに渡さない */
const NEEDED =
	/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|LANG|LC_ALL|TERM|CI|GH_CONFIG_DIR|GIT_CONFIG_GLOBAL|NPM_CONFIG_USERCONFIG)$/i;

/** GitHub、git、npm のログインは、使えない値で上書きする。消すだけだと、保存されたログインを探しに行く */
export const cleanEnv = () => ({
	...Object.fromEntries(
		Object.entries(process.env).filter(([key]) => NEEDED.test(key)),
	),
	GH_TOKEN: "none",
	GITHUB_TOKEN: "none",
	GIT_SSH_COMMAND: "false",
	GIT_TERMINAL_PROMPT: "0",
	GCM_INTERACTIVE: "never",
	NPM_TOKEN: "none",
	NODE_AUTH_TOKEN: "none",
});
