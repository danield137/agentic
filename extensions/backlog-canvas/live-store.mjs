import { createHash, randomBytes } from "node:crypto";
import {
    closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync,
    realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const recordLimit = 128;
const byteLimit = 64 * 1024;
const recordName = /^([0-9a-f]{64})\.json$/;

export class LiveError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export const liveKey = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const liveRevision = () => randomBytes(16).toString("hex");

export function liveScope({ root, path }) {
    const { dev, ino } = statSync(root);
    return liveKey(root, dev, ino, path);
}

function directory(path, create) {
    if (create) {
        try {
            mkdirSync(path, { mode: 0o700 });
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
        }
    }
    const info = lstatSync(path);
    if (!info.isDirectory() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o022)))) {
        throw new LiveError(409, "Live storage must be a non-redirected directory writable only by this user.");
    }
    return path;
}

function scopeDirectory(scope, create) {
    const home = process.env.COPILOT_HOME || join(homedir(), ".copilot");
    if (!isAbsolute(home)) throw new LiveError(409, "COPILOT_HOME must be absolute to use Live.");
    try {
        return ["extensions", "backlog-canvas", "artifacts", "live-v1", scope]
            .reduce((parent, name) => directory(join(parent, name), create), realpathSync(home));
    } catch (error) {
        if (!create && error.code === "ENOENT") return null;
        throw error;
    }
}

function readRecord(directory, id) {
    let fd;
    try {
        fd = openSync(join(directory, `${id}.json`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
    try {
        const info = fstatSync(fd);
        if (!info.isFile() || !info.size || info.size > byteLimit) {
            throw new LiveError(422, "A stored Live report is not a regular file of the expected size.");
        }
        if (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077))) {
            throw new LiveError(409, "Stored Live reports must be private to this user.");
        }
        const buffer = Buffer.alloc(info.size);
        let length = 0;
        while (length < buffer.length) {
            const count = readSync(fd, buffer, length, buffer.length - length, null);
            if (!count) throw new LiveError(409, "A stored Live report changed while being read.");
            length += count;
        }
        const record = JSON.parse(buffer.toString("utf8"));
        if (record.id !== id || !Array.isArray(record.updates) || !record.updates.length) {
            throw new LiveError(422, "A stored Live report is invalid.");
        }
        return record;
    } finally {
        closeSync(fd);
    }
}

function listIds(directory) {
    return readdirSync(directory).flatMap((name) => {
        const match = name.match(recordName);
        return match ? [match[1]] : [];
    });
}

export function readLiveReport(scope, id) {
    const directory = scopeDirectory(scope, false);
    return directory && readRecord(directory, id);
}

export function listLiveReports(scope) {
    const directory = scopeDirectory(scope, false);
    if (!directory) return [];
    return listIds(directory).map((id) => readRecord(directory, id)).filter(Boolean);
}

function saveReport(directory, record) {
    const contents = JSON.stringify(record);
    if (Buffer.byteLength(contents) > byteLimit) throw new LiveError(422, "The Live report is too large. Shorten its evidence or diff.");
    const temporary = join(directory, `${liveRevision()}.tmp`);
    try {
        writeFileSync(temporary, contents, { flag: "wx", mode: 0o600 });
        renameSync(temporary, join(directory, `${record.id}.json`));
    } finally {
        rmSync(temporary, { force: true });
    }
}

export function changeLiveReport(scope, id, change) {
    const directory = scopeDirectory(scope, true);
    const lock = join(directory, "write.lock");
    try {
        closeSync(openSync(lock, "wx", 0o600));
    } catch (error) {
        if (error.code !== "EEXIST") throw error;
        throw new LiveError(409, "Another Live write holds this backlog's lock. Read again before retrying.");
    }
    try {
        const current = readRecord(directory, id);
        if (!current && listIds(directory).length >= recordLimit) throw new LiveError(409, "This backlog has reached the Live report limit.");
        const next = { ...change(current), id, revision: liveRevision() };
        saveReport(directory, next);
        return next;
    } finally {
        unlinkSync(lock);
    }
}
