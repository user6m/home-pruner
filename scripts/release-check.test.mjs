import { expect, test } from "vitest";
import { compareVersions, shouldRelease } from "./release-check.mjs";

const TAGS = ["0.2.0", "v1.0.3", "v1.0.4"];

test("タグのないバージョンだけを公開する", () => {
	expect(shouldRelease("1.0.5", TAGS)).toBe(true);
	expect(shouldRelease("1.0.10", TAGS)).toBe(true);
	expect(shouldRelease("1.0.0", [])).toBe(true);
});

test("依存関係の更新などでバージョンが同じままなら、公開しない", () => {
	expect(shouldRelease("1.0.4", TAGS)).toBe(false);
});

test("公開済みより古いバージョンと、形の違うバージョンは止める", () => {
	expect(() => shouldRelease("1.0.2", TAGS)).toThrow("より古い");
	for (const version of ["1.0", "v1.0.5", "1.0.5-beta.1", "1.0.5\nx=1", ""]) {
		expect(() => shouldRelease(version, TAGS)).toThrow("形ではない");
	}
});

test("バージョンは文字ではなく数として比べる", () => {
	expect(compareVersions("1.0.10", "v1.0.9")).toBeGreaterThan(0);
	expect(compareVersions("1.9.0", "2.0.0")).toBeLessThan(0);
	expect(compareVersions("1.0.4", "v1.0.4")).toBe(0);
});
