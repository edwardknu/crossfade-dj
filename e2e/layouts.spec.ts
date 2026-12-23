import { expect, test } from '@playwright/test'
import { addFiles, badLayout, beeps, loadDecks, open } from './helpers'
import { fakeAudio } from './fake-audio'

const SIZES = { desktop: [1440, 900], laptop: [1280, 760], small: [1366, 640], macbook: [1440, 780], fullhd: [1920, 950], tall: [1600, 860], ipadpro13: [1366, 1024], ipad11: [1194, 834], ipadmini: [1133, 744], ipad9: [1080, 810], portrait: [820, 1180], phone: [390, 844] } as const

for (const [name, [width, height]] of Object.entries(SIZES)) {
  test(`${name} ${width}x${height}: nothing cut off or overlapping, touch targets large enough`, async ({ page }, info) => {
    if (info.project.name === 'webkit-ipad') await fakeAudio(page)
    if (info.project.name === 'chromium' ? width < 1280 : width > 1366 || /laptop|desktop|small|macbook|fullhd|tall/.test(name)) test.skip()
    await page.setViewportSize({ width, height })
    await open(page)
    const compact = width < 900
    if (!compact) await page.getByRole('tab', { name: /^(Library|Playlists)/ }).click()
    await addFiles(page, [{ name: 'Someone - A fairly long track name to test cutting.wav', buffer: beeps(120, 1000, 30) }, { name: 'Two.wav', buffer: beeps(126, 500, 30) }])
    if (info.project.name !== 'webkit-ipad') await loadDecks(page, 'A fairly long track name to test cutting', 'Two')
    const shots = compact ? ['Deck 1', 'Mixer', 'Library', 'Effects'] : info.project.name === 'chromium' ? ['Playlists', 'Effects', 'Sampler', 'Recordings'] : ['Pads', 'Library', 'Effects', 'Sampler', 'Recordings']
    for (const tab of shots) {
      await page.getByRole('tab', { name: new RegExp('^' + tab) }).click()
      await page.waitForTimeout(150)
      await page.screenshot({ path: `test-results/shots/${info.project.name}-${name}-${tab.replace(' ', '')}.png` })
      const bad = await badLayout(page, info.project.name !== 'chromium')
      expect.soft(bad, `${name} ${tab}`).toEqual([])
    }
  })
}
