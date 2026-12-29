import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { EOL, tmpdir } from 'node:os'
import * as path from 'node:path'
import { describe, test } from 'node:test'

// The last newline before a delimiter belongs to the file protocol.
// Preserve all other newlines, including a command's trailing newline.
function parseOutputs(content: string) {
  const outputs: Record<string, string> = {}
  const lines = content.split(EOL)
  assert.equal(lines.pop(), '')
  for (let i = 0; i < lines.length; i++) {
    const header = /^(\w+)<<(.+)$/.exec(lines[i])
    assert.ok(header, 'Expected a multiline output header')
    const [, key, delimiter] = header
    assert.ok(!Object.hasOwn(outputs, key), `Duplicate output: ${key}`)
    const end = lines.indexOf(delimiter, i + 1)
    assert.ok(end > i + 1, `Missing value or delimiter for ${key}`)
    outputs[key] = lines.slice(i + 1, end).join(EOL)
    i = end
  }
  return outputs
}

const node = `"${process.execPath}"`

for (const entrypoint of ['lib/main.js', 'dist/index.js']) {
  describe(entrypoint, () => {
    function runMain(command: string, cwd = '', expectedStatus = 0) {
      const dir = fs.mkdtempSync(path.join(tmpdir(), 'command-result-'))
      try {
        const file = path.join(dir, 'output')
        fs.writeFileSync(file, '')
        const result = spawnSync(process.execPath, [entrypoint], {
          env: {
            ...process.env,
            INPUT_COMMAND: command,
            INPUT_CWD: cwd,
            GITHUB_OUTPUT: file,
          },
          encoding: 'utf8',
          timeout: 10_000,
        })
        if (result.error) throw result.error
        assert.equal(result.status, expectedStatus, result.stderr)
        const content = fs.readFileSync(file, 'utf8')
        if (expectedStatus !== 0) assert.equal(content, '')
        return {
          stdout: result.stdout,
          stderr: result.stderr,
          outputs: parseOutputs(content),
        }
      } finally {
        fs.rmSync(dir, { recursive: true })
      }
    }

    test('properly handles single-line stdout', () => {
      const { stdout, outputs } = runMain('echo "Hello world"')
      assert.ok(stdout.includes('Starting command.'))
      assert.ok(stdout.includes('echo Hello world\nHello world'))
      assert.ok(stdout.includes('Finished command.'))
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: 'Hello world\n',
        stderr: '',
      })
    })

    test('properly handles multi-line stdout', () => {
      const { outputs } = runMain('echo "Hello\nworld"')
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: 'Hello\nworld\n',
        stderr: '',
      })
    })

    test('works with option `cwd`', () => {
      const { outputs } = runMain('pwd', './lib')
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: path.resolve('lib') + '\n',
        stderr: '',
      })
    })

    test('properly captures stderr', () => {
      const { outputs } = runMain(
        `${node} -e "process.stderr.write('warning')"`,
      )
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: '',
        stderr: 'warning',
      })
    })

    test('reports a failed ls command without failing the action', () => {
      const { stdout, outputs } = runMain('ls /unkown/path/')
      assert.ok(stdout.includes('ls /unkown/path/'))
      assert.match(outputs.exitCode, /^[12]$/)
      assert.equal(outputs.stdout, '')
      assert.match(outputs.stderr, /^.*No such file or directory\n$/)
    })

    test('fails with unknown command', () => {
      const { stdout, stderr } = runMain('unknown', '', 1)
      assert.ok(stdout.includes('Unable to locate executable file: unknown.'))
      assert.ok(
        stderr.includes('Error: Unable to locate executable file: unknown.'),
      )
    })

    test('captures both streams without failing on a nonzero command exit code', () => {
      const { outputs } = runMain(
        `${node} -e "process.stdout.write('out'); process.stderr.write('err'); process.exitCode = 7"`,
      )
      assert.deepEqual(outputs, { exitCode: '7', stdout: 'out', stderr: 'err' })
    })

    test('fails when the required command is empty', () => {
      const { stderr } = runMain('', '', 1)
      assert.match(stderr, /Input required and not supplied: command/)
    })

    test('preserves multiline stderr', () => {
      const { outputs } = runMain(
        `${node} -e "console.error('one'); console.error('two')"`,
      )
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: '',
        stderr: 'one\ntwo\n',
      })
    })

    test('preserves UTF-8 on both streams', () => {
      const { outputs } = runMain(
        `${node} -e "process.stdout.write('日本語🌸'); process.stderr.write('警告⚠️')"`,
      )
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: '日本語🌸',
        stderr: '警告⚠️',
      })
    })

    test('preserves spaces, blank lines and trailing newlines', () => {
      const { outputs } = runMain(
        `${node} -e "console.log('  first  '); console.log(); console.log(' last  '); console.log()"`,
      )
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: '  first  \n\n last  \n\n',
        stderr: '',
      })
    })

    test('fails when cwd does not exist', () => {
      const { stderr } = runMain('pwd', './missing-directory', 1)
      assert.match(stderr, /cwd: .*missing-directory does not exist/)
    })

    test('passes quoted arguments containing spaces as separate values', () => {
      const { outputs } = runMain(
        `${node} -e "process.stdout.write(JSON.stringify(process.argv.slice(1)))" "one two" "three four"`,
      )
      assert.deepEqual(outputs, {
        exitCode: '0',
        stdout: '["one two","three four"]',
        stderr: '',
      })
    })
  })
}
