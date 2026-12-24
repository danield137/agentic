import { createHash, randomBytes } from "node:crypto";
import {
    closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync,
    realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const recordLimit = 128;
const byteLimit = 64 * 1024;
const recordName = /^([0-9a-f]{64})\.json$/;
const lockOwnerName = /^([1-9]\d{0,9})-[0-9a-f]{32}$/;

export class LiveError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export const liveKey = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const liveRevision = () => randomBytes(16).toString("hex");

export function liveScope({ root, path }) {
    // The device number can change on reboot even when the workspace has not changed.
    const { ino } = statSync(root);
    return liveKey(root, ino, path);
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
        throw new LiveError(409, "The canvas's storage must be a non-redirected directory writable only by this user.");
    }
    return path;
}

// The folder for what the canvas keeps, or a folder inside it. Without create, returns null when there is none yet.
export function artifactDirectory(names, create) {
    const home = process.env.COPILOT_HOME || join(homedir(), ".copilot");
    if (!isAbsolute(home)) throw new LiveError(409, "COPILOT_HOME must be an absolute path.");
    try {
        return ["extensions", "backlog-canvas", "artifacts", ...names]
            .reduce((parent, name) => directory(join(parent, name), create), realpathSync(home));
    } catch (error) {
        if (!create && error.code === "ENOENT") return null;
        throw error;
    }
}

function scopeDirectory(scope, create) {
    return artifactDirectory(["live-v1", scope], create);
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

export function saveFile(directory, name, contents) {
    const temporary = join(directory, `${liveRevision()}.tmp`);
    try {
        writeFileSync(temporary, contents, { flag: "wx", mode: 0o600 });
        renameSync(temporary, join(directory, name));
    } finally {
        rmSync(temporary, { force: true });
    }
}

function saveReport(directory, record) {
    const contents = JSON.stringify(record);
    if (Buffer.byteLength(contents) > byteLimit) throw new LiveError(422, "The Live report is too large. Shorten its evidence or diff.");
    saveFile(directory, `${record.id}.json`, contents);
}

function lockConflict() {
    return new LiveError(409, "Another Live write holds this backlog's lock. Read again before retrying.");
}

function ownerExited(owner) {
    const pid = Number(owner.match(lockOwnerName)?.[1]);
    if (!pid || pid > 0x7fffffff) return false;
    try {
        process.kill(pid, 0);
    } catch (error) {
        if (error.code === "ESRCH") return true;
        if (error.code !== "EPERM") throw error;
    }
    return false;
}

function releaseLock(lock, owner) {
    if (owner) {
        try {
            unlinkSync(join(lock, owner));
        } catch (error) {
            if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
        }
    }
    // Remove only an empty directory; concurrent recovery may have installed a new owner.
    try {
        rmdirSync(lock);
    } catch (error) {
        if (!["ENOENT", "ENOTDIR", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
    }
}

function recoverLock(lock) {
    const info = lstatSync(lock, { throwIfNoEntry: false });
    if (!info) return;
    if (!info.isDirectory()) {
        throw new LiveError(409, "This Live lock has no verifiable owner. Close older Backlog sessions before clearing their write.lock.");
    }
    let owners;
    try {
        owners = readdirSync(lock);
    } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
    }
    if (owners.length && (owners.length !== 1 || !ownerExited(owners[0]))) throw lockConflict();
    releaseLock(lock, owners[0]);
}

function publishLock(candidate, lock) {
    try {
        renameSync(candidate, lock);
        return true;
    } catch (error) {
        const windowsCollision = process.platform === "win32" && ["EACCES", "EPERM"].includes(error.code) &&
            lstatSync(lock, { throwIfNoEntry: false });
        if (!windowsCollision && !["EEXIST", "ENOTEMPTY", "ENOTDIR", "EISDIR"].includes(error.code)) throw error;
        return false;
    }
}

function acquireLock(directory) {
    const lock = join(directory, "write.lock");
    const owner = `${process.pid}-${liveRevision()}`;
    const candidate = mkdtempSync(join(directory, ".write-lock-"));
    try {
        // Publish the directory and its unique owner together.
        writeFileSync(join(candidate, owner), "", { flag: "wx", mode: 0o600 });
        if (!publishLock(candidate, lock)) {
            recoverLock(lock);
            if (!publishLock(candidate, lock)) throw lockConflict();
        }
        return () => releaseLock(lock, owner);
    } catch (error) {
        releaseLock(candidate, owner);
        throw error;
    }
}

export function changeLiveReport(scope, id, change) {
    const directory = scopeDirectory(scope, true);
    const release = acquireLock(directory);
    try {
        const current = readRecord(directory, id);
        if (!current && listIds(directory).length >= recordLimit) throw new LiveError(409, "This backlog has reached the Live report limit.");
        const next = { ...change(current), id, revision: liveRevision() };
        saveReport(directory, next);
        return next;
    } finally {
        release();
    }
}
