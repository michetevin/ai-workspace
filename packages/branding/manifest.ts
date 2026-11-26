import { z } from 'zod'

const hexColor = z.string().regex(/^#[a-f0-9]{6}$/i)
export const brandingManifest = z.strictObject({
  version: z.literal(1),
  primary: hexColor,
  secondary: hexColor,
  accent: hexColor,
  theme: z.enum(['light', 'dark']),
  typography: z.enum(['Segoe UI', 'Arial', 'Georgia']),
})
export type Branding = z.infer<typeof brandingManifest>
export const neutralBrand: Branding = {
  version: 1,
  primary: '#286b4b',
  secondary: '#244236',
  accent: '#81a68c',
  theme: 'light',
  typography: 'Segoe UI',
}
