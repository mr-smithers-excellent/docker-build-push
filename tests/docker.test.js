import { jest } from '@jest/globals';

jest.unstable_mockModule('@actions/core', () => ({
  setFailed: jest.fn(),
  info: jest.fn(),
  warning: jest.fn(),
  getInput: jest.fn(),
  setOutput: jest.fn()
}));

const core = await import('@actions/core');
const { default: cp } = await import('child_process');
const { default: fs } = await import('fs');
const { default: MockDate } = await import('mockdate');
const docker = await import('../src/docker.js');
const { cpOptions } = await import('../src/utils.js');

describe('Create full image name', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('ghcr.io includes the lowercased owner and does not warn', () => {
    expect(docker.createFullImageName('ghcr.io', 'image-name', 'MockOrg')).toBe('ghcr.io/mockorg/image-name');
    expect(core.warning).not.toHaveBeenCalled();
  });

  test('Legacy docker.pkg.github.com includes the owner and warns that it is deprecated', () => {
    expect(docker.createFullImageName('docker.pkg.github.com', 'repo/image-name', 'MockOrg')).toBe(
      'docker.pkg.github.com/mockorg/repo/image-name'
    );
    expect(core.warning).toHaveBeenCalledTimes(1);
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('docker.pkg.github.com is deprecated'));
  });

  test('Other registries do not include the owner and do not warn', () => {
    expect(docker.createFullImageName('docker.io', 'user/image-name', 'MockOrg')).toBe('docker.io/user/image-name');
    expect(core.warning).not.toHaveBeenCalled();
  });
});

describe('Create Docker image tags', () => {
  let addLatest;
  let addTimestamp;

  beforeEach(() => {
    MockDate.set(new Date('2023-06-13T00:00:00'));
    addLatest = false;
    addTimestamp = false;
  });

  afterEach(() => {
    MockDate.reset();
    delete process.env.GITHUB_REF;
    delete process.env.GITHUB_SHA;
    core.setFailed.mockClear();
  });

  test('Create from tag push', () => {
    process.env.GITHUB_REF = 'refs/tags/v1.0';
    process.env.GITHUB_SHA = '8d93430eddafb926c668181c71f579556f68668c';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('v1.0');
    expect(tags.length).toEqual(1);
  });

  test('Create from tag push with addLatest', () => {
    process.env.GITHUB_REF = 'refs/tags/v1.0';
    process.env.GITHUB_SHA = '8d93430eddafb926c668181c71f579556f68668c';
    addLatest = true;

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('v1.0');
    expect(tags).toContain('latest');
    expect(tags.length).toEqual(2);
  });

  test('Create from tag push with addLatest passed as string', () => {
    process.env.GITHUB_REF = 'refs/tags/v1.0';
    process.env.GITHUB_SHA = '8d93430eddafb926c668181c71f579556f68668c';
    addLatest = 'true';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('v1.0');
    expect(tags).toContain('latest');
    expect(tags.length).toEqual(2);
  });

  test('Create from tag push with addTimestamp', () => {
    process.env.GITHUB_REF = 'refs/tags/v1.0';
    process.env.GITHUB_SHA = '8d93430eddafb926c668181c71f579556f68668c';
    addLatest = true;
    addTimestamp = true;

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('v1.0');
    expect(tags).toContain('latest');
    expect(tags.length).toEqual(2);
  });

  test('Create from tag push with capital letters', () => {
    process.env.GITHUB_REF = 'refs/tags/V1.0';
    process.env.GITHUB_SHA = '60336540c3df28b52b1e364a65ff5b8f6ec135b8';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('v1.0');
    expect(tags.length).toEqual(1);
  });

  test('Create from master branch push', () => {
    process.env.GITHUB_REF = 'refs/heads/master';
    process.env.GITHUB_SHA = '79d9bbba94cdbe372703f184e82c102107c71264';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('master-79d9bbb');
    expect(tags.length).toEqual(1);
  });

  test('Create from dev branch push with addLatest', () => {
    process.env.GITHUB_REF = 'refs/heads/dev';
    process.env.GITHUB_SHA = '79d9bbba94cdbe372703f184e82c102107c71264';
    addLatest = true;

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('dev-79d9bbb');
    expect(tags).toContain('latest');
    expect(tags.length).toEqual(2);
  });

  test('Create from dev branch push with addTimestamp', () => {
    process.env.GITHUB_REF = 'refs/heads/dev';
    process.env.GITHUB_SHA = '79d9bbba94cdbe372703f184e82c102107c71264';
    addTimestamp = true;

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags.length).toEqual(1);
    const tag = tags[0];

    const baseTag = tag.substring(0, 11);
    expect(baseTag).toEqual('dev-79d9bbb');

    const timestamp = tag.substring(12, tag.length);
    expect(timestamp).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]+$/);
  });

  test('Create from feature branch pre-pended with Jira ticket number', () => {
    process.env.GITHUB_REF = 'refs/heads/jira-123/feature/some-cool-feature';
    process.env.GITHUB_SHA = 'f427b0b731ed7664ce4a9fba291ab25fa2e57bd3';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('jira-123-feature-some-cool-feature-f427b0b');
    expect(tags.length).toEqual(1);
  });

  test('Create from feature branch without Jira number', () => {
    process.env.GITHUB_REF = 'refs/heads/no-jira-number';
    process.env.GITHUB_SHA = 'd3c98d2f50ab48322994ad6f80e460bde166b32f';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('no-jira-number-d3c98d2');
    expect(tags.length).toEqual(1);
  });

  test('Create from feature branch with capital letters', () => {
    process.env.GITHUB_REF = 'refs/heads/SOME-mixed-CASE-Branch';
    process.env.GITHUB_SHA = '152568521eb446d7b331a4e7c1215d29605bf884';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags).toContain('some-mixed-case-branch-1525685');
    expect(tags.length).toEqual(1);
  });

  test('Create from pull request', () => {
    process.env.GITHUB_REF = 'refs/pull/1/merge';
    process.env.GITHUB_SHA = '89977b79ba5102dab6f3687e6c3b9c1cda878d0a';

    const tags = docker.createTags(addLatest, false);

    expect(tags.length).toEqual(1);
    expect(tags[0]).toBe('pr-1-89977b7');
  });

  test('Create from pull request with timestamp', () => {
    process.env.GITHUB_REF = 'refs/pull/1/merge';
    process.env.GITHUB_SHA = '89977b79ba5102dab6f3687e6c3b9c1cda878d0a';

    const tags = docker.createTags(addLatest, true);

    expect(tags.length).toEqual(1);
    expect(tags[0]).toBe('pr-1-89977b7-2023-06-13.000600');
  });

  test('Create from unknown event (not supported)', () => {
    process.env.GITHUB_REF = 'refs/unknown/';
    process.env.GITHUB_SHA = '89977b79ba5102dab6f3687e6c3b9c1cda878d0a';

    const tags = docker.createTags(addLatest, addTimestamp);

    expect(tags.length).toEqual(0);
    expect(core.setFailed).toHaveBeenCalledWith(
      'Unsupported GitHub event - only supports push https://help.github.com/en/articles/events-that-trigger-workflows#push or pull https://docs.github.com/en/actions/using-workflows/events-that-trigger-workflows#pull_request'
    );
  });
});

// Commands also receive env: process.env, so match the options we care about.
const withOptions = options => expect.objectContaining(options);

describe('Docker build, login & push commands', () => {
  // Spies (not reassignment) so afterAll restores the real functions for other test files.
  jest.spyOn(cp, 'execSync').mockImplementation(() => {});
  jest.spyOn(cp, 'execFileSync').mockImplementation(() => {});
  jest.spyOn(fs, 'existsSync').mockImplementation(() => {});

  // No command may ever be run through a shell (GHSA-5g33-2833-gvqh).
  afterEach(() => {
    expect(cp.execSync).not.toHaveBeenCalled();
  });

  afterEach(() => {
    cp.execSync.mockReset();
    cp.execFileSync.mockReset();
    fs.existsSync.mockReset();
    core.setFailed.mockReset();
  });

  afterAll(() => {
    cp.execSync.mockRestore();
    cp.execFileSync.mockRestore();
    fs.existsSync.mockRestore();
    core.setFailed.mockRestore();
  });

  describe('Build image', () => {
    let buildOpts;
    let dockerfile;

    beforeEach(() => {
      buildOpts = {
        tags: undefined,
        buildArgs: undefined,
        labels: undefined,
        target: undefined,
        buildDir: '.',
        enableBuildKit: false,
        platform: undefined
      };
      dockerfile = 'Dockerfile';
    });

    test('No Dockerfile', () => {
      const image = 'gcr.io/some-project/image';
      buildOpts.tags = ['v1'];
      dockerfile = 'Dockerfile.nonexistent';

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith(dockerfile);
      expect(core.setFailed).toHaveBeenCalledWith(`Dockerfile does not exist in location ${dockerfile}`);
    });

    test('Dockerfile exists', () => {
      const image = 'gcr.io/some-project/image';
      buildOpts.tags = ['v1'];
      fs.existsSync.mockReturnValueOnce(false);

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['build', '--file=Dockerfile', `--tag=${image}:v1`, '.'],
        withOptions(cpOptions)
      );
    });

    test('Build with build args', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.buildArgs = ['VERSION=latest', 'BUILD_DATE=2020-01-14'];

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        [
          'build',
          '--file=Dockerfile',
          `--tag=${image}:latest`,
          '--build-arg=VERSION=latest',
          '--build-arg=BUILD_DATE=2020-01-14',
          '.'
        ],
        withOptions(cpOptions)
      );
    });

    test('Build with labels and target', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.labels = ['version=1.0', 'maintainer=mr-smithers-excellent'];
      buildOpts.target = 'builder';

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        [
          'build',
          '--file=Dockerfile',
          `--tag=${image}:latest`,
          '--label=version=1.0',
          '--label=maintainer=mr-smithers-excellent',
          '--target=builder',
          '.'
        ],
        withOptions(cpOptions)
      );
    });

    test('Build with platform', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.platform = 'linux/amd64,linux/arm64';

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['build', '--file=Dockerfile', `--tag=${image}:latest`, '--platform=linux/amd64,linux/arm64', '.'],
        withOptions(cpOptions)
      );
    });

    test('Build with cache from and cache to', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.cacheFrom = ['type=gha'];
      buildOpts.cacheTo = ['type=gha,mode=max'];

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        [
          'build',
          '--file=Dockerfile',
          `--tag=${image}:latest`,
          '--cache-from=type=gha',
          '--cache-to=type=gha,mode=max',
          '.'
        ],
        withOptions(cpOptions)
      );
    });

    test('Build with only cache from', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.cacheFrom = ['type=registry,ref=myimage:cache'];

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['build', '--file=Dockerfile', `--tag=${image}:latest`, '--cache-from=type=registry,ref=myimage:cache', '.'],
        withOptions(cpOptions)
      );
    });

    test('Build with only cache to', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.cacheTo = ['type=gha,mode=max'];

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['build', '--file=Dockerfile', `--tag=${image}:latest`, '--cache-to=type=gha,mode=max', '.'],
        withOptions(cpOptions)
      );
    });

    test('Build with multiple cache from sources', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.cacheFrom = ['type=registry,ref=img:PR-1-buildcache', 'type=registry,ref=img:buildcache'];

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        [
          'build',
          '--file=Dockerfile',
          `--tag=${image}:latest`,
          '--cache-from=type=registry,ref=img:PR-1-buildcache',
          '--cache-from=type=registry,ref=img:buildcache',
          '.'
        ],
        withOptions(cpOptions)
      );
    });

    test('Build with multiple cache to destinations', () => {
      const image = 'docker.io/this-project/that-image';
      buildOpts.tags = ['latest'];
      buildOpts.cacheTo = ['type=gha,mode=max', 'type=registry,ref=img:buildcache,mode=max'];

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        [
          'build',
          '--file=Dockerfile',
          `--tag=${image}:latest`,
          '--cache-to=type=gha,mode=max',
          '--cache-to=type=registry,ref=img:buildcache,mode=max',
          '.'
        ],
        withOptions(cpOptions)
      );
    });

    test('Build in different directory', () => {
      const image = 'gcr.io/some-project/image';
      buildOpts.tags = ['v1'];
      buildOpts.buildDir = 'working-dir';

      docker.build(image, dockerfile, buildOpts);
      expect(fs.existsSync).toHaveBeenCalledWith('Dockerfile');
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['build', '--file=Dockerfile', `--tag=${image}:v1`, 'working-dir'],
        withOptions(cpOptions)
      );
    });
  });

  describe('Registry login', () => {
    let username;
    let password;
    let registry;

    beforeEach(() => {
      username = undefined;
      password = undefined;
      registry = undefined;
    });

    test('Docker Hub login', () => {
      username = 'mrsmithers';
      password = 'areallysecurepassword';
      registry = 'docker.io';

      docker.login(username, password, registry);

      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['login', `--username=${username}`, '--password-stdin', registry],
        withOptions({ input: password })
      );
    });

    test('ECR login', () => {
      cp.execFileSync.mockReturnValueOnce('ecr-token');
      registry = '123456789123.dkr.ecr.us-east-1.amazonaws.com';

      docker.login(username, password, registry);

      expect(cp.execFileSync).toHaveBeenCalledWith('aws', ['ecr', 'get-login-password', '--region=us-east-1']);
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['login', '--username=AWS', '--password-stdin', registry],
        withOptions({ input: 'ecr-token' })
      );
    });

    test('ECR Windows login', () => {
      cp.execFileSync.mockReturnValueOnce('ecr-token');
      process.env.RUNNER_OS = 'Windows';
      registry = '123456789123.dkr.ecr.us-east-1.amazonaws.com';

      docker.login(username, password, registry);

      expect(cp.execFileSync).toHaveBeenCalledWith('aws', ['ecr', 'get-login-password', '--region=us-east-1']);
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['login', '--username=AWS', '--password-stdin', registry],
        withOptions({ input: 'ecr-token' })
      );
    });

    test('Skip login command if skipPush is set to true', () => {
      const skipPush = true;
      docker.login(username, password, registry, skipPush);

      expect(cp.execFileSync.mock.calls.length).toEqual(0);
    });

    test('Missing username or password should throw an error', () => {
      docker.login(undefined, undefined, registry);

      expect(cp.execFileSync.mock.calls.length).toEqual(0);
      expect(core.setFailed).toHaveBeenCalled();
    });

    test('returns undefined if empty login and does not execute command', () => {
      docker.login(username, password, registry);

      expect(cp.execFileSync.mock.calls.length).toEqual(0);
    });
  });

  describe('Docker push', () => {
    test('Docker Hub push with single tag', () => {
      const imageName = 'gcr.io/my-project/image';
      const tags = ['v1'];

      docker.push(imageName, tags);

      expect(cp.execFileSync).toHaveBeenCalledWith('docker', ['push', `${imageName}:v1`], withOptions(cpOptions));
    });

    test('Docker Hub push with multiple tags', () => {
      const imageName = 'gcr.io/my-project/image';
      const tags = ['v1', 'latest'];

      docker.push(imageName, tags);

      expect(cp.execFileSync).toHaveBeenCalledWith('docker', ['push', `${imageName}:v1`], withOptions(cpOptions));
      expect(cp.execFileSync).toHaveBeenCalledWith('docker', ['push', `${imageName}:latest`], withOptions(cpOptions));
    });

    test('Skip push command if skipPush is set to true', () => {
      const buildOpts = {
        skipPush: true
      };
      docker.push('my-org/my-image', ['latest'], buildOpts);

      expect(cp.execFileSync.mock.calls.length).toEqual(0);
    });

    test('Skip push command if multiPlatform is set to true', () => {
      const buildOpts = {
        multiPlatform: true
      };
      docker.push('my-org/my-image', ['latest'], buildOpts);

      expect(cp.execFileSync.mock.calls.length).toEqual(0);
    });
  });
  describe('Shell metacharacters in inputs (GHSA-5g33-2833-gvqh)', () => {
    const payloads = [
      'x; touch /tmp/pwned #',
      'x$(touch /tmp/pwned)',
      'x`touch /tmp/pwned`',
      'x | touch /tmp/pwned',
      'x && id'
    ];

    test.each(payloads)('build passes %p to docker as literal arguments', payload => {
      const buildOpts = {
        tags: [payload],
        buildArgs: [`KEY=${payload}`],
        labels: [`label=${payload}`],
        target: payload,
        platform: payload,
        ssh: [payload],
        secrets: [payload],
        cacheFrom: [payload],
        cacheTo: [payload],
        buildDir: payload
      };

      docker.build('img', payload, buildOpts);

      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        [
          'build',
          `--file=${payload}`,
          `--tag=img:${payload}`,
          `--build-arg=KEY=${payload}`,
          `--label=label=${payload}`,
          `--target=${payload}`,
          `--platform=${payload}`,
          `--ssh=${payload}`,
          `--secret=${payload}`,
          `--cache-from=${payload}`,
          `--cache-to=${payload}`,
          payload
        ],
        withOptions(cpOptions)
      );
    });

    test.each(payloads)('login passes %p to docker as literal arguments', payload => {
      docker.login(payload, 'password', `registry.example.com/${payload}`);

      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['login', `--username=${payload}`, '--password-stdin', `registry.example.com/${payload}`],
        withOptions({ input: 'password' })
      );
    });

    test.each(payloads)('push passes %p to docker as a literal argument', payload => {
      docker.push(`img${payload}`, [payload]);

      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['push', `img${payload}:${payload}`],
        withOptions(cpOptions)
      );
    });

    test('ECR region and registry are passed as literal arguments', () => {
      cp.execFileSync.mockReturnValueOnce('ecr-token');
      const registry = '1.dkr.ecr.us-east-1;id;.amazonaws.com';

      docker.login(undefined, undefined, registry);

      expect(cp.execFileSync).toHaveBeenCalledWith('aws', ['ecr', 'get-login-password', '--region=us-east-1;id;']);
      expect(cp.execFileSync).toHaveBeenCalledWith(
        'docker',
        ['login', '--username=AWS', '--password-stdin', registry],
        withOptions({ input: 'ecr-token' })
      );
    });

    test('enableBuildKit sets DOCKER_BUILDKIT in the environment, not the command', () => {
      docker.build('img', 'Dockerfile', { tags: ['v1'], buildDir: '.', enableBuildKit: true });

      const [file, args, options] = cp.execFileSync.mock.calls[0];
      expect(file).toEqual('docker');
      expect(args).toEqual(['build', '--file=Dockerfile', '--tag=img:v1', '.']);
      expect(options.env.DOCKER_BUILDKIT).toEqual('1');
    });

    test.each([
      ['build context', () => docker.build('img', 'Dockerfile', { tags: ['v1'], buildDir: '--output=/tmp' })],
      ['registry', () => docker.login('user', 'password', '--config=/tmp')],
      ['image reference', () => docker.push('--help', ['v1'])]
    ])('rejects a %s that starts with "-"', (_name, run) => {
      expect(run).toThrow('must not start with "-"');
      expect(cp.execFileSync).not.toHaveBeenCalled();
    });
  });
});
