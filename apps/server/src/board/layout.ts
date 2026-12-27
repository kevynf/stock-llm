import { z } from 'zod'
import { tileDraft } from '../genui/widgets.js'

const boardTile = tileDraft.extend({
  id:z.uuid(),
  position:z.strictObject({col:z.int().min(0).max(5),row:z.int().min(0).max(99)}).nullable(),
})

export const boardTiles = z.array(boardTile).max(80).superRefine((tiles,ctx) => {
  const occupied = new Set<number>()
  const ids = new Set<string>()
  for (const tile of tiles) {
    if (ids.has(tile.id)) return ctx.addIssue({code:'custom',message:'磁贴重复'})
    ids.add(tile.id)
    if (!tile.position) continue
    const {col,row} = tile.position
    if (col + tile.width > 6 || row + tile.height > 100) return ctx.addIssue({code:'custom',message:'超出看板范围'})
    for (let top = row; top < row + tile.height; top++) {
      for (let left = col; left < col + tile.width; left++) {
        const cell = top * 6 + left
        if (occupied.has(cell)) return ctx.addIssue({code:'custom',message:'磁贴重叠'})
        occupied.add(cell)
      }
    }
  }
})
