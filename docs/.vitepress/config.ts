import { defineConfig } from 'vitepress'

const repo = 'https://github.com/emdzej/tv-module-wiki'

export default defineConfig({
  title: 'TV Module Wiki',
  description: 'BMW TV tuner modules for the board monitor: hardware, firmware, I-Bus, diagnosis, flash access',
  lang: 'en-US',
  cleanUrls: true,
  lastUpdated: true,
  head: [['meta', { name: 'theme-color', content: '#1c6ef2' }]],
  themeConfig: {
    nav: [
      { text: 'Which module?', link: '/modules' },
      { text: 'C165 module (SW 11)', link: '/sw11/' },
      { text: 'SDA 6000 module (SW 12)', link: '/sw12/' },
      { text: 'Downloads', link: '/downloads' },
    ],
    sidebar: [
      { text: 'Start', items: [
        { text: 'Which module do I have?', link: '/modules' },
        { text: 'Downloads', link: '/downloads' },
      ] },
      { text: 'C165 module, 6 911 221 SW 11', collapsed: false, items: [
        { text: 'Overview', link: '/sw11/' },
        { text: 'Hardware', link: '/sw11/hardware' },
        { text: 'Reading the flash', link: '/sw11/reading' },
        { text: 'Firmware architecture', link: '/sw11/firmware' },
        { text: 'I-Bus commands', link: '/sw11/ibus' },
        { text: 'Diagnostic jobs', link: '/sw11/diagnosis' },
        { text: 'Video, audio and I/O', link: '/sw11/video-audio' },
        { text: 'OSD and MEGATEXT', link: '/sw11/osd' },
        { text: 'Camera and audio source', link: '/sw11/camera-audio' },
        { text: 'Other software: SW 10, SW 15', link: '/sw11/sw15' },
        { text: 'Open items', link: '/sw11/open-items' },
      ] },
      { text: 'SDA 6000 module, 6 945 298 SW 12', collapsed: false, items: [
        { text: 'Overview', link: '/sw12/' },
        { text: 'Hardware', link: '/sw12/hardware' },
        { text: 'Reading the flash', link: '/sw12/reading' },
        { text: 'Boot, memory and interrupts', link: '/sw12/boot-memory' },
        { text: 'RTOS tasks', link: '/sw12/rtos' },
        { text: 'I-Bus', link: '/sw12/ibus' },
        { text: 'EEPROM', link: '/sw12/eeprom' },
        { text: 'Display generator', link: '/sw12/display' },
        { text: 'I/O chip and camera', link: '/sw12/io-chip' },
        { text: 'Flash programming', link: '/sw12/flash-programming' },
        { text: 'Patching', link: '/sw12/patching' },
      ] },
      { text: 'About', items: [
        { text: 'Sources and credits', link: '/credits' },
      ] },
    ],
    socialLinks: [{ icon: 'github', link: repo }],
    search: { provider: 'local' },
    editLink: { pattern: `${repo}/edit/main/docs/:path` },
    footer: {
      message: 'Not affiliated with BMW, Loewe or Lear. Designed and built in Poland by <a href="https://emdzej.pl">Michał Jaskólski</a>.',
    },
  },
})
