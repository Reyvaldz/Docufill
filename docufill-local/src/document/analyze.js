import { readOfficePackage } from './package.js'
import { analyzeWord } from './word.js'
import { analyzeWorkbook } from './workbook.js'

export async function analyzeTemplate(file, limits) {
  const { format, parts } = await readOfficePackage(file, limits)
  return { format, ...(format === 'docx' ? analyzeWord(parts) : analyzeWorkbook(parts)) }
}
