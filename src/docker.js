import cp from 'child_process';
import * as core from '@actions/core';
import fs from 'fs';
import { isGitHubTag, isBranch, isPullRequest, branchRefToSlug, prRefToSlug, tagRefToSlug } from './github.js';
import { timestamp, cpOptions, asBool } from './utils.js';

const LEGACY_GITHUB_REGISTRY = 'docker.pkg.github.com';
const GITHUB_REGISTRY_URLS = [LEGACY_GITHUB_REGISTRY, 'ghcr.io'];

const LEGACY_GITHUB_REGISTRY_WARNING =
  `${LEGACY_GITHUB_REGISTRY} is deprecated and no longer tested by this action. ` +
  'Pushes fail with "401 Unauthorized" when Docker uses the containerd image store, ' +
  'which is the default on Docker 29+ and on ubuntu-latest runners. Migrate to ghcr.io: ' +
  'https://docs.github.com/en/packages/working-with-a-github-packages-registry/migrating-to-the-container-registry-from-the-docker-registry';

// Create the full Docker image name with registry prefix (without tags)
const createFullImageName = (registry, image, githubOwner) => {
  if (registry === LEGACY_GITHUB_REGISTRY) {
    core.warning(LEGACY_GITHUB_REGISTRY_WARNING);
  }
  if (GITHUB_REGISTRY_URLS.includes(registry)) {
    return `${registry}/${githubOwner.toLowerCase()}/${image}`;
  }
  return `${registry}/${image}`;
};

// Create Docker tags based on input flags & Git branch
const createTags = (addLatest, addTimestamp) => {
  core.info('Creating Docker image tags...');
  const sha = process.env.GITHUB_SHA || '';
  const ref = (process.env.GITHUB_REF || '').toLowerCase();
  const shortSha = sha.substring(0, 7);
  const dockerTags = [];

  if (isGitHubTag(ref)) {
    // If GitHub tag exists, use it as the Docker tag
    dockerTags.push(tagRefToSlug(ref));
  } else if (isBranch(ref)) {
    // If we're not building a tag, use branch-prefix-{GIT_SHORT_SHA) as the Docker tag
    // refs/heads/jira-123/feature/something
    const safeBranchName = branchRefToSlug(ref);
    const baseTag = `${safeBranchName}-${shortSha}`;
    const tag = addTimestamp ? `${baseTag}-${timestamp()}` : baseTag;
    dockerTags.push(tag);
  } else if (isPullRequest(ref)) {
    // pull_request event, use pr-{PR_NUMBER)-{GIT_SHORT_SHA) as the Docker tag
    const safePrRefName = prRefToSlug(ref);
    const baseTag = `pr-${safePrRefName}-${shortSha}`;
    const tag = addTimestamp ? `${baseTag}-${timestamp()}` : baseTag;
    dockerTags.push(tag);
  } else {
    core.setFailed(
      'Unsupported GitHub event - only supports push https://help.github.com/en/articles/events-that-trigger-workflows#push or' +
        ' pull https://docs.github.com/en/actions/using-workflows/events-that-trigger-workflows#pull_request'
    );
  }

  if (asBool(addLatest)) {
    dockerTags.push('latest');
  }

  core.info(`Docker tags created: ${dockerTags}`);
  return dockerTags;
};

// Commands are run with execFileSync and an argument array, never through a
// shell: action inputs (tags, build args, labels, registry, ...) can contain
// attacker-influenced text, so they must reach docker as literal arguments.
// Flag values use the --flag=value form so a value starting with "-" can't be
// read as a separate flag. See GHSA-5g33-2833-gvqh.
const docker = (args, options = cpOptions) => cp.execFileSync('docker', args, { env: process.env, ...options });

// Positional arguments (image references, registries, the build context) must
// not start with "-", or docker would parse them as flags.
const positional = (value, name) => {
  if (typeof value === 'string' && value.startsWith('-')) {
    throw new Error(`Invalid ${name} "${value}": must not start with "-"`);
  }
  return value;
};

// Build the 'docker build' argument list based on inputs provided
const createBuildArgs = (imageName, dockerfile, buildOpts) => {
  const args = buildOpts.multiPlatform ? ['buildx', 'build'] : ['build'];

  args.push(`--file=${dockerfile}`);
  buildOpts.tags.forEach(tag => args.push(`--tag=${imageName}:${tag}`));

  (buildOpts.buildArgs || []).forEach(arg => args.push(`--build-arg=${arg}`));
  (buildOpts.labels || []).forEach(label => args.push(`--label=${label}`));

  if (buildOpts.target) {
    args.push(`--target=${buildOpts.target}`);
  }

  if (buildOpts.platform) {
    args.push(`--platform=${buildOpts.platform}`);
  }

  if (buildOpts.multiPlatform && !buildOpts.skipPush) {
    args.push('--push');
  }

  (buildOpts.ssh || []).forEach(ssh => args.push(`--ssh=${ssh}`));
  (buildOpts.secrets || []).forEach(secret => args.push(`--secret=${secret}`));
  (buildOpts.cacheFrom || []).forEach(ref => args.push(`--cache-from=${ref}`));
  (buildOpts.cacheTo || []).forEach(ref => args.push(`--cache-to=${ref}`));

  args.push(positional(buildOpts.buildDir, 'directory'));
  return args;
};

// Perform 'docker build' command
const build = (imageName, dockerfile, buildOpts) => {
  if (!fs.existsSync(dockerfile)) {
    core.setFailed(`Dockerfile does not exist in location ${dockerfile}`);
  }

  // Setup buildx driver
  if (buildOpts.multiPlatform && !buildOpts.overrideDriver) {
    docker(['buildx', 'create', '--use']);
  }

  const args = createBuildArgs(imageName, dockerfile, buildOpts);
  const options = buildOpts.enableBuildKit
    ? { ...cpOptions, env: { ...process.env, DOCKER_BUILDKIT: '1' } }
    : cpOptions;

  core.info(`Building Docker image ${imageName} with tags ${buildOpts.tags}...`);
  core.info(`BuildCommand ${buildOpts.enableBuildKit ? 'DOCKER_BUILDKIT=1 ' : ''}docker ${args.join(' ')}`);
  docker(args, options);
};

const isEcr = registry => registry && registry.includes('amazonaws');

const getRegion = registry => registry.substring(registry.indexOf('ecr.') + 4, registry.indexOf('.amazonaws'));

// Log in to provided Docker registry
const login = (username, password, registry) => {
  // If using ECR, use the AWS CLI login command in favor of docker login
  if (isEcr(registry)) {
    const region = getRegion(registry);
    core.info(`Logging into ECR region ${region}...`);
    const ecrPassword = cp.execFileSync('aws', ['ecr', 'get-login-password', `--region=${region}`]);
    docker(['login', '--username=AWS', '--password-stdin', positional(registry, 'registry')], { input: ecrPassword });
  } else if (username && password) {
    core.info(`Logging into Docker registry ${registry}...`);
    docker(['login', `--username=${username}`, '--password-stdin', positional(registry, 'registry')], {
      input: password
    });
  } else {
    core.setFailed('Must supply Docker registry credentials to push image!');
  }
};

// Push Docker image & all tags
const push = (imageName, tags, buildOpts) => {
  if (buildOpts?.multiPlatform) {
    core.info('Input multiPlatform is set to true, skipping Docker push step...');
    return;
  }
  if (buildOpts?.skipPush) {
    core.info('Input skipPush is set to true, skipping Docker push step...');
    return;
  }

  // Ensure tags is an array
  const tagArray = Array.isArray(tags) ? tags : [tags];
  core.info(`Pushing individual tags ${tagArray} for Docker image ${imageName}...`);

  tagArray.forEach(tag => {
    core.info(`Pushing tag: ${tag}`);
    docker(['push', positional(`${imageName}:${tag}`, 'image')]);
  });
};

export { createFullImageName, createTags, build, login, push };
