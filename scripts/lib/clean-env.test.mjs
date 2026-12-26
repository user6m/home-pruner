import { afterEach, expect, test, vi } from "vitest";
import { cleanEnv } from "./clean-env.mjs";
import { Sandbox } from "./sandbox.mjs";

afterEach(() => vi.unstubAllEnvs());

test("要る環境変数だけを渡し、ログインは使えない値にする", () => {
	const secrets = {
		GH_TOKEN: "secret",
		GH_ENTERPRISE_TOKEN: "secret",
		NPM_TOKEN: "secret",
		AWS_SECRET_ACCESS_KEY: "secret",
		GIT_CONFIG_COUNT: "1",
		GIT_CONFIG_KEY_0: "http.extraHeader",
		GIT_CONFIG_VALUE_0: "secret",
		GIT_DIR: "secret",
		AUTO_DEV_DIR: "secret",
	};
	for (const [key, value] of Object.entries(secrets)) vi.stubEnv(key, value);
	const sandbox = new Sandbox();
	sandbox.remove();
	for (const env of [cleanEnv(), sandbox.env]) {
		expect(Object.values(env)).not.toContain("secret");
		expect(env).not.toHaveProperty("GIT_CONFIG_COUNT");
		expect(env).toMatchObject({ GH_TOKEN: "none", GIT_SSH_COMMAND: "false" });
	}
	expect(sandbox.env.GH_CONFIG_DIR).toBe(sandbox.home);
});
