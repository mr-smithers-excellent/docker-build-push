// End-to-end check for GHSA-5g33-2833-gvqh: run the real child_process calls
// against a stub `docker` executable and confirm that shell metacharacters in
// inputs never execute.
import { jest } from '@jest/globals';
import fs from 'fs';
import os from 'os';
import path from 'path';

jest.unstable_mockModule('@actions/core', () => ({
  info: jest.fn(),
  warning: jest.fn(),
  setFailed: jest.fn()
}));

const docker = await import('../src/docker.js');

const describeUnix = process.platform === 'win32' ? describe.skip : describe;

describeUnix('Commands never run through a shell', () => {
  let dir;
  let marker;
  let argsLog;
  let stdinLog;
  let originalPath;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbp-no-shell-'));
    marker = path.join(dir, 'pwned');
    argsLog = path.join(dir, 'args');
    stdinLog = path.join(dir, 'stdin');
    const stub = path.join(dir, 'docker');
    // Like real docker, read stdin for --password-stdin. A stub that exits
    // without reading it can make writing the password fail with EPIPE.
    fs.writeFileSync(
      stub,
      [
        '#!/bin/sh',
        `for a in "$@"; do printf '%s\\n' "$a" >> "${argsLog}"; done`,
        `case " $* " in *" --password-stdin "*) cat > "${stdinLog}" ;; esac`,
        ''
      ].join('\n')
    );
    fs.chmodSync(stub, 0o755);
    originalPath = process.env.PATH;
    process.env.PATH = `${dir}${path.delimiter}${originalPath}`;
  });

  afterEach(() => {
    process.env.PATH = originalPath;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const recordedArgs = () => fs.readFileSync(argsLog, 'utf8').trimEnd().split('\n');

  test('build', () => {
    const payload = `x; touch ${marker} #`;
    const dockerfile = path.join(dir, 'Dockerfile');
    fs.writeFileSync(dockerfile, 'FROM scratch\n');

    docker.build('img', dockerfile, {
      tags: [payload],
      buildArgs: [`KEY=$(touch ${marker})`],
      labels: [`l=\`touch ${marker}\``],
      buildDir: '.'
    });

    expect(fs.existsSync(marker)).toBe(false);
    expect(recordedArgs()).toEqual([
      'build',
      `--file=${dockerfile}`,
      `--tag=img:${payload}`,
      `--build-arg=KEY=$(touch ${marker})`,
      `--label=l=\`touch ${marker}\``,
      '.'
    ]);
  });

  test('login', () => {
    docker.login(`u | touch ${marker}`, 'password', `r && touch ${marker}`);

    expect(fs.existsSync(marker)).toBe(false);
    expect(recordedArgs()).toEqual([
      'login',
      `--username=u | touch ${marker}`,
      '--password-stdin',
      `r && touch ${marker}`
    ]);
    expect(fs.readFileSync(stdinLog, 'utf8')).toBe('password');
  });

  test('push', () => {
    docker.push('img', [`v1; touch ${marker}`]);

    expect(fs.existsSync(marker)).toBe(false);
    expect(recordedArgs()).toEqual(['push', `img:v1; touch ${marker}`]);
  });
});
