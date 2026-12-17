// The text a `git commit` command will carry, read where git reads it: -m /
// --message text, the -F / --file file, a single heredoc on `-F -`, and
// --trailer values. Shared by enforce-co-author and the pre-commit review.
//
// The message is read before the command runs, so a file the same command
// writes, a name the shell computes, a relative path behind a `cd`, and a
// stdin that is not one heredoc cannot be read reliably. Each is reported as
// `problem` with the remedy, never guessed at.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { tokenize, parseGitSegment, inspectCommitArgs, findDirectoryChange } = require('./commit-command');

// A value the shell computes when it runs, so a hook cannot know it.
const DYNAMIC_RE = /[$`]/;
// `<(cmd)` / `>(cmd)`: a file only bash creates, when it runs.
const PROCESS_SUBSTITUTION_RE = /[<>]\(/;
// A --trailer value: `key: value` or `key=value`, blanks allowed around the separator.
const TRAILER_SPLIT_RE = /^[ \t]*([^:=\s]+)[ \t]*[:=][ \t]*/;

// Args:
//   p: a file path as typed; `~` and `~/x` mean the home directory.
//   cwd: the directory a relative path is read from.
// Returns:
//   the absolute path.
function messagePath(p, cwd) {
    if (p === '~' || p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
    return path.resolve(cwd, p);
}

// Args:
//   command: the whole Bash command.
//   name: a file name.
// Returns:
//   how many times `name` appears in the command as a whole path component:
//   after a `/` counts, and so does attached to a -F (`-Fname`, `-sFname`);
//   inside a longer word does not.
function countNameInCommand(command, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const start = '(?:(?<![\\w.-])|(?<=(?:^|[\\s"\'])-[A-Za-z]*F))';
    return (command.match(new RegExp(start + escaped + '(?![\\w./-])', 'g')) || []).length;
}

// Why a message file cannot be read reliably when the hook runs, or null.
// A file the same command writes is read stale or not at all, and a relative
// path behind a `cd` or `git -C` is read from the wrong directory. A write may
// reach the file by another path (`cd d && printf x > m` for `-F d/m`), so the
// check counts its base name, not the path as typed.
//
// Args:
//   command: the whole Bash command.
//   file: the -F value as typed.
//   changesDirectory: whether git runs somewhere other than the hook's cwd.
// Returns:
//   the reason to block, or null when the file can be read now.
function messageFileProblem(command, file, changesDirectory) {
    if (DYNAMIC_RE.test(file) || PROCESS_SUBSTITUTION_RE.test(file)) {
        return 'The commit message file ' + file + ' is only known when the shell runs. ' +
            'Name the file literally';
    }
    if (countNameInCommand(command, path.basename(file)) > 1) {
        return 'The commit message file ' + file + ' is also named elsewhere in this command, ' +
            'so it may be written after this hook reads it. Write the message file in its own ' +
            'command, then commit';
    }
    if (changesDirectory && !path.isAbsolute(file) && !file.startsWith('~')) {
        return 'This command runs git from another directory (cd, git -C), so the relative message file ' +
            file + ' cannot be found from here. Use an absolute path';
    }
    return null;
}

// Args:
//   seg: one simple command from tokenize(): { words, heredocs, stdinSources }.
// Returns:
//   the heredoc text, or null when the heredoc is not the one stdin source:
//   bash feeds git the last, and a pipe or `<file` is not readable here.
function stdinText(seg) {
    if (seg.heredocs.length !== 1 || seg.stdinSources !== 1) return null;
    return seg.heredocs[0];
}

// Args:
//   file: the -F value as typed.
//   seg: the commit's segment.
//   ctx: { command, cwd, changesDirectory }.
// Returns:
//   { text } or { problem }.
function readMessageFile(file, seg, ctx) {
    if (file === '-' || file === '/dev/stdin') {
        const text = stdinText(seg);
        if (text === null) {
            return { problem: 'The commit message on stdin can only be checked when one heredoc on the ' +
                'commit itself supplies it. Write the message to a file in its own command, then commit -F <file>' };
        }
        return { text };
    }
    const problem = messageFileProblem(ctx.command, file, ctx.changesDirectory);
    if (problem) return { problem };
    try {
        return { text: fs.readFileSync(messagePath(file, ctx.cwd), 'utf-8') };
    } catch (e) {
        return { problem: 'The commit message file ' + file + ' could not be read (' + ((e && e.code) || 'error') +
            '), so any refactor declaration or Co-Authored-By trailer in it cannot be checked' };
    }
}

// Args:
//   trailer: a --trailer value.
// Returns:
//   the value as a trailer line, `key: value`, whichever separator it used.
function trailerLine(trailer) {
    return trailer.replace(TRAILER_SPLIT_RE, '$1: ');
}

// Args:
//   seg: one simple command from tokenize().
//   ctx: { command, cwd, changesDirectory } -- the whole command, the hook's
//     directory, and whether any segment runs cd/pushd/popd.
// Returns:
//   null when the segment is not a `git commit`; otherwise
//   { texts, trailers, hasMessage, dynamic, problem }: `texts` is every -m
//   text, file text, heredoc and trailer line; `trailers` the trailer lines
//   alone; `hasMessage` whether it writes a new message (false for an editor,
//   -C/--fixup reuse, an --amend that keeps its message); `dynamic` whether a
//   -m value is only known when the shell runs; `problem` the first reason a
//   message could not be read, or null.
function readSegmentMessages(seg, ctx) {
    const git = parseGitSegment(seg.words);
    if (!git || git.sub !== 'commit') return null;
    const args = inspectCommitArgs(git.args);
    const trailers = args.trailers.map(trailerLine);
    const result = {
        texts: [...args.messages], trailers,
        hasMessage: args.messages.length > 0 || args.files.length > 0,
        dynamic: args.messages.some(m => DYNAMIC_RE.test(m)), problem: null,
    };
    if (!result.hasMessage) return result;
    for (const file of args.files) {
        const read = readMessageFile(file, seg, { ...ctx, changesDirectory: ctx.changesDirectory || git.otherRepo });
        if (read.problem) {
            result.problem = read.problem;
            return result;
        }
        result.texts.push(read.text);
    }
    result.texts.push(...trailers);
    return result;
}

// Args:
//   command: the whole Bash command.
//   opts: { cwd } -- where a relative message file is read from.
// Returns:
//   { texts, problem, dynamic }: every message text of every `git commit` in
//   the command, the first reason one could not be read (else null), and
//   whether any commit has a -m value only known when the shell runs.
//   Trailers are part of `texts`: the pre-commit review's refactor
//   declaration treats a trailer as part of the message.
//   For a dynamic -m (`-m "$(cat <<EOF ...)"`) the texts hold the literal
//   shell source, not the message: the caller must treat `dynamic: true` as
//   "message unknown".
//   A commit with no message source (`hasMessage` false, such as
//   `--amend --no-edit --trailer "K: v"`) returns before its trailers are
//   added, so it adds nothing to `texts`.
//   On a problem, `texts` holds what was read before it and omits the failing
//   commit's trailers (they are appended after its files are read).
function readCommitMessages(command, opts) {
    const cwd = (opts && opts.cwd) || process.cwd();
    const segments = tokenize(command);
    const changesDirectory = segments.some(seg => findDirectoryChange(seg.words) !== null);
    const texts = [];
    let dynamic = false;
    for (const seg of segments) {
        const got = readSegmentMessages(seg, { command, cwd, changesDirectory });
        if (!got) continue;
        texts.push(...got.texts);
        dynamic = dynamic || got.dynamic;
        if (got.problem) return { texts, problem: got.problem, dynamic };
    }
    return { texts, problem: null, dynamic };
}

module.exports = { readCommitMessages, readSegmentMessages };
