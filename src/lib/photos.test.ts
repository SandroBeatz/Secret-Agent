import { describe, expect, it } from 'vitest'
import { fitSize, MAX_SIDE, photoPath } from './photos'

describe('сжатие фото', () => {
  it('длинная сторона — не больше 1600 px, пропорции сохраняются', () => {
    expect(fitSize(4032, 3024)).toEqual({ width: 1600, height: 1200 })
    expect(fitSize(3024, 4032)).toEqual({ width: 1200, height: 1600 })
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitSize(MAX_SIDE, 10)).toEqual({ width: MAX_SIDE, height: 10 })
  })
})

it('путь в хранилище: папка задания, папка агента, файл по id фото', () => {
  expect(photoPath('t1', 'a1', 'p1')).toBe('t1/a1/p1.jpg')
})
