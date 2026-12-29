import * as cp from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import * as process from 'process'

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

const outDirParent = path.join(import.meta.dirname, 'test')
const outDirPrefix = path.join(outDirParent, 'out-')

for (const entrypoint of ['lib/main.js', 'dist/index.js']) {
  describe(entrypoint, () => {
    function runMain(inputs: NodeJS.ProcessEnv) {
      const result = cp.spawnSync(process.execPath, [entrypoint], {
        env: { ...process.env, INPUT_CWD: '', ...inputs },
        encoding: 'utf8',
        timeout: 10_000,
      })
      if (result.error) throw result.error
      return {
        exitCode: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
      }
    }

    before(() => {
      if (!fs.existsSync(outDirParent)) {
        fs.mkdirSync(outDirParent)
      }
    })

    after(() => {
      fs.rmSync(outDirParent, { recursive: true })
    })

    test('properly handles single-line stdout', () => {
      const [outFile, readOutFile] = tempFile()
      const { stdout } = runMain({
        INPUT_COMMAND: 'echo "Hello world"',
        GITHUB_OUTPUT: outFile,
      })
      const outFileContent = readOutFile()

      assert.ok(stdout.includes('Starting command.'))
      assert.ok(stdout.includes('echo Hello world\nHello world'))
      assert.ok(stdout.includes('Finished command.'))

      // `[\w-]` matches the delimiter.
      assert.match(outFileContent, /exitCode<<[\w-]+\n0\n/)
      assert.match(outFileContent, /stdout<<[\w-]+\nHello world\n/)
      assert.match(outFileContent, /stderr<<[\w-]+\n\n/)
    })

    test('properly handles multi-line stdout', () => {
      const [outFile, readOutFile] = tempFile()
      runMain({
        INPUT_COMMAND: 'echo "Hello\nworld"',
        GITHUB_OUTPUT: outFile,
      })
      const outFileContent = readOutFile()

      // `[\w-]` matches the delimiter.
      assert.match(outFileContent, /exitCode<<[\w-]+\n0\n/)
      assert.match(outFileContent, /stdout<<[\w-]+\nHello\nworld\n/)
      assert.match(outFileContent, /stderr<<[\w-]+\n\n/)
    })

    test('works with option `cwd`', () => {
      const [outFile, readOutFile] = tempFile()
      runMain({
        INPUT_COMMAND: 'ls',
        INPUT_CWD: './lib',
        GITHUB_OUTPUT: outFile,
      })
      const outFileContent = readOutFile()

      // `[\w-]` matches the delimiter.
      assert.match(outFileContent, /exitCode<<[\w-]+\n0\n/)
      assert.match(outFileContent, /stdout<<[\w-]+\nmain\.js\n/)
      assert.match(outFileContent, /stderr<<[\w-]+\n\n/)
    })

    test('properly captures stderr', () => {
      const [outFile, readOutFile] = tempFile()
      const { exitCode, stdout } = runMain({
        INPUT_COMMAND: 'ls /unkown/path/',
        GITHUB_OUTPUT: outFile,
      })
      const outFileContent = readOutFile()

      assert.equal(exitCode, 0)
      assert.ok(stdout.includes('ls /unkown/path/'))

      // `[\w-]` matches the delimiter.
      // The `exitCode` can be 1 or 2 depending on the environment.
      assert.match(outFileContent, /exitCode<<[\w-]+\n[12]\n/)
      assert.match(outFileContent, /stdout<<[\w-]+\n\n/)
      assert.match(
        outFileContent,
        /stderr<<[\w-]+\n.*No such file or directory\n/,
      )
    })

    test('fails with unknown command', () => {
      const [outFile, readOutFile] = tempFile()
      const { exitCode, stdout, stderr } = runMain({
        INPUT_COMMAND: 'unknown',
        GITHUB_OUTPUT: outFile,
      })
      const outFileContent = readOutFile()

      assert.equal(exitCode, 1)
      assert.ok(stdout.includes('Unable to locate executable file: unknown.'))
      assert.ok(
        stderr.includes('Error: Unable to locate executable file: unknown.'),
      )
      assert.equal(outFileContent, '')
    })

    test('captures both streams and preserves a nonzero command exit code', () => {
      const [outFile, readOutFile] = tempFile()
      const { exitCode } = runMain({
        INPUT_COMMAND: `"${process.execPath}" -e "process.stdout.write('out'); process.stderr.write('err'); process.exit(7)"`,
        GITHUB_OUTPUT: outFile,
      })

      // A failed command is reported as an output; it does not fail the Action.
      assert.equal(exitCode, 0)
      assert.match(readOutFile(), /exitCode<<[\w-]+\n7\n/)
      assert.match(readOutFile(), /stdout<<[\w-]+\nout\n/)
      assert.match(readOutFile(), /stderr<<[\w-]+\nerr\n/)
    })

    test('fails when the required command is empty', () => {
      const [outFile, readOutFile] = tempFile()
      const { exitCode } = runMain({
        INPUT_COMMAND: '',
        GITHUB_OUTPUT: outFile,
      })

      assert.equal(exitCode, 1)
      assert.equal(readOutFile(), '')
    })
  })
}

/**
 * Helper: prepare a temporary file.
 */
function tempFile(): [string, () => string] {
  const directory = fs.mkdtempSync(outDirPrefix)
  const file = path.join(directory, 'out')
  fs.appendFileSync(file, '', { encoding: 'utf8' })

  function read(): string {
    return fs.readFileSync(file, { encoding: 'utf8' })
  }

  return [file, read]
}
