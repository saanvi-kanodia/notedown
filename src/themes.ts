export type ThemeId = 'white' | 'dark' | 'space' | 'forest' | 'mountain' | 'ocean' | 'brandnew'

export interface Backdrop {
  id: string
  title: string
  credit: string
  /** CSS object-position, so the subject sits in the gaps beside the page. */
  position?: string
}

export interface Theme {
  id: ThemeId
  name: string
  note: string
  backdrops: Backdrop[]
}

export const THEMES: Theme[] = [
  {
    id: 'space',
    name: 'Space',
    note: 'Your photos and NASA’s',
    backdrops: [
      { id: 'space-station', title: 'Station above Earth', credit: 'Space station after undocking, STS-132. Image: NASA', position: 'center 40%' },
      { id: 'space-yours-moon', title: 'The Moon in colour', credit: '', position: 'right center' },
      { id: 'space-yours-station', title: 'Station over the clouds', credit: '' },
      { id: 'space-yours-base', title: 'Base on the Moon', credit: 'Artist’s concept' },
      { id: 'space-earthset', title: 'Earthset over the Moon', credit: 'Earthset, Artemis II. Image: NASA' },
      { id: 'space-moon', title: 'First quarter Moon', credit: 'First quarter Moon, Lunar Reconnaissance Orbiter. Image: NASA' },
      { id: 'space-farside', title: 'Earth from the far side', credit: 'Earth from beyond the Moon, Artemis II. Image: NASA' },
    ],
  },
  {
    id: 'forest',
    name: 'Forest',
    note: 'Real photos of misty forests',
    backdrops: [
      { id: 'forest-mist-pines', title: 'Mist over pines', credit: 'Photo: Patrick Fore, CC0', position: '20% 60%' },
      { id: 'forest-fog-slope', title: 'Fog on the slope', credit: 'Dolomites. Photo: Vadim Sherbakov, CC0' },
      { id: 'forest-treeline', title: 'Treeline in fog', credit: 'Photo: Milo McDowell, CC0', position: 'center bottom' },
      { id: 'forest-white-sky', title: 'Pines under a white sky', credit: 'Mount Tamalpais. Photo: Emanuel Hahn, CC0', position: 'right bottom' },
      { id: 'forest-sunrise', title: 'Sun through the trees', credit: 'Photo: Peter Heeling, CC0' },
    ],
  },
  {
    id: 'mountain',
    name: 'Mountain',
    note: 'Open country and high ranges',
    backdrops: [
      { id: 'mountain-yours', title: 'Fields under the clouds', credit: '' },
      { id: 'mountain-pale-ranges', title: 'Pale blue ranges', credit: 'Photo: kazuend, CC0', position: 'center 70%' },
      { id: 'mountain-fog-peak', title: 'Peak in the clouds', credit: 'Photo: Slawek K, CC0' },
      { id: 'mountain-peaks-forest', title: 'Peaks above the forest', credit: 'Photo: Katie Moum, CC0' },
      { id: 'mountain-clouds-below', title: 'Clouds below the ridge', credit: 'Photo: Cristina Gottardi, CC0', position: 'right center' },
      { id: 'mountain-caucasus', title: 'Caucasus in cloud', credit: 'Caucasus Mountains. Photo: Sylwia Bartyzel, CC0' },
    ],
  },
  {
    id: 'ocean',
    name: 'Ocean',
    note: 'Real photos of open water',
    backdrops: [
      { id: 'ocean-sailboats', title: 'Two sails on the horizon', credit: '' },
      { id: 'ocean-sparkle', title: 'Sun on the water', credit: '' },
      { id: 'ocean-sea-mist', title: 'Calm sea in soft mist', credit: 'Photo: Kate Chikina, CC0' },
      { id: 'ocean-sailboat', title: 'Sailboat on dark water', credit: 'Photo: Lance Asper, CC0', position: 'right center' },
      { id: 'ocean-still-sea', title: 'Still sea', credit: 'Photo: Eric Wüstenhagen, CC0' },
      { id: 'ocean-long-exposure', title: 'Slow water at dusk', credit: 'Haleiwa, Hawaii. Photo: Jeremy Bishop, CC0' },
    ],
  },
  {
    id: 'brandnew',
    name: 'Brand new',
    note: 'Tiny people, big green field',
    backdrops: [
      { id: 'brandnew-pencil', title: 'Follow the pencil', credit: '', position: '70% center' },
      { id: 'brandnew-desks', title: 'Everyone writing', credit: '' },
      { id: 'brandnew-steps', title: 'Steps down', credit: '' },
      { id: 'brandnew-bridge', title: 'Across the gap', credit: '' },
    ],
  },
  { id: 'white', name: 'Light', note: 'Plain and bright', backdrops: [] },
  { id: 'dark', name: 'Dark', note: 'Plain and dark', backdrops: [] },
]

/** Themes with light text on a dark page. */
export const isDarkTheme = (id: string) => id === 'space' || id === 'ocean' || id === 'brandnew' || id === 'dark'

export const themeById = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0]

export const backdropUrl = (id: string) => `/backdrops/${id}.webp`
export const backdropThumb = (id: string) => `/backdrops/${id}-thumb.webp`

/** A built-in font, or a Google font as g:<id> (see fonts.ts). */
export type PageFont = 'sans' | 'serif' | 'mono' | `g:${string}`
