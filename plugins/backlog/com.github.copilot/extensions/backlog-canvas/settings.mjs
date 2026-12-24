import { constants, readFileSync } from "node:fs";
import { join } from "node:path";
import { artifactDirectory, LiveError, saveFile } from "./live-store.mjs";

// The page's settings, such as Show completed. Every canvas has an address of its own, so the browser can't keep them.
// There's one file for all of this user's backlogs.
const fileName = "settings.json";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function readSettings() {
    const directory = artifactDirectory([], false);
    if (!directory) return {};
    try {
        const flag = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
        const settings = JSON.parse(readFileSync(join(directory, fileName), { encoding: "utf8", flag }));
        return isObject(settings) ? settings : {};
    } catch (error) {
        // Nothing was saved yet, or the file is damaged. The next save replaces it.
        if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
        return {};
    }
}

export function saveSettings(settings) {
    if (!isObject(settings)) throw new LiveError(400, "Send the settings as a JSON object.");
    // The page sends only the setting that changed, so this keeps the others.
    saveFile(artifactDirectory([], true), fileName, JSON.stringify({ ...readSettings(), ...settings }));
}
