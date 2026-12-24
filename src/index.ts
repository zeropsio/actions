import * as core from '@actions/core'
import * as exec from '@actions/exec'
import * as cache from '@actions/cache'

// get.zerops.io mirrors the zcli releases since v1.0.47 and switches to a new version only after all its files are there.
// GitHub is the fallback for older releases and for outages, as in zcli's install.sh.
const RELEASES_URLS = [
  'https://get.zerops.io/zcli/releases',
  'https://github.com/zeropsio/zcli/releases'
]
const ZCLI_TARGET = 'linux-amd64'

const HELP_MESSAGE =
  '💡 Need help? Join our Discord community at https://discord.gg/zeropsio'

// latestVersion reads the tag from the redirect of releases/latest (Location: .../releases/tag/<tag>).
async function latestVersion(): Promise<string> {
  for (const base of RELEASES_URLS) {
    try {
      const response = await fetch(`${base}/latest`, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(10000)
      })
      const tag = response.headers.get('location')?.split('/').pop() ?? ''
      if (/^v\d+\.\d+\.\d+/.test(tag)) {
        return tag
      }
      core.info(
        `No zcli release tag in the response from ${base}/latest (status ${response.status})`
      )
    } catch (error) {
      core.info(
        `${base}/latest failed: ${error instanceof Error ? error.message : error}`
      )
    }
  }
  throw new Error(
    `No zcli release tag in the responses from ${RELEASES_URLS.join(' and ')}`
  )
}

async function download(version: string, zcliPath: string) {
  for (const base of RELEASES_URLS) {
    const url = `${base}/download/${version}/zcli-${ZCLI_TARGET}`
    const exitCode = await exec.exec(
      'curl',
      [
        '--fail',
        '--location',
        '--connect-timeout',
        '10',
        '--silent',
        '--show-error',
        '--output',
        zcliPath,
        url
      ],
      { ignoreReturnCode: true }
    )
    if (exitCode === 0) {
      return
    }
  }
  throw new Error(`zcli ${version} could not be downloaded for ${ZCLI_TARGET}`)
}

async function run() {
  try {
    const serviceId = core.getInput('service-id', { required: true })
    const accessToken = core.getInput('access-token', { required: true })

    if (!accessToken || accessToken.trim() === '') {
      throw new Error(
        `Zerops access token is empty or not provided. Make sure you have set the access-token input in your workflow file or repository secrets.\n${HELP_MESSAGE}`
      )
    }

    const zcliPath = '/usr/local/bin/zcli'
    const version = core.getInput('zcli-version') || (await latestVersion())
    const zcliCacheKey = `zcli-${ZCLI_TARGET}-${version}`

    const cacheKey = await cache.restoreCache([zcliPath], zcliCacheKey)
    if (cacheKey) {
      core.info('💡 Zerops CLI cache hit')
    } else {
      core.info('😲 Zerops CLI cache miss')

      core.info(`⚡ Installing Zerops CLI ${version}...`)
      try {
        await download(version, zcliPath)
        await exec.exec('chmod', ['+x', zcliPath])
      } catch (installError) {
        throw new Error(
          `😵‍💫 Failed to download or install Zerops CLI: ${installError instanceof Error ? installError.message : 'Unknown error'}\n${HELP_MESSAGE}`
        )
      }

      await cache.saveCache([zcliPath], zcliCacheKey)
    }

    core.exportVariable('ZEROPS_TOKEN', accessToken)

    core.info('⚡ Logging in with Zerops token...')
    try {
      await exec.exec(`zcli login ${accessToken}`)
    } catch (loginError) {
      throw new Error(
        `😵‍💫 Failed to authenticate with Zerops. 🧐 Please check if your access token is valid and properly configured in your repository secrets.\n${HELP_MESSAGE}`
      )
    }

    const deployCommand = `zcli push --serviceId ${serviceId}`
    core.info(`⚡ Executing: ${deployCommand}`)
    await exec.exec(deployCommand)

    core.info('✅ Deployment completed successfully.')
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.includes('access token')) {
        core.setFailed(`⚠️ Authentication Error: ${error.message}`)
      } else {
        core.setFailed(`⚠️ Action failed with error: ${error.message}`)
      }
    } else {
      core.setFailed(`⚠️ Action failed with an unknown error.\n${HELP_MESSAGE}`)
    }
  }
}

run()
