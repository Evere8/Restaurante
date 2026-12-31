import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { fotoCarta, localCafe } from '../lib/fotosCarta.mjs'
test('Las imágenes de referencia solo se asignan a la carta de CoffeeeVip', () => {
  assert.equal(fotoCarta('otro', 'Torta marmolada'), null)
  assert.equal(fotoCarta(localCafe, 'Mbejú 4 Quesos'), '/carta/mbeju.webp')
  assert.equal(fotoCarta(localCafe, 'Mandi´O Chyryry'), '/carta/mandy.webp')
  assert.equal(fotoCarta(localCafe, 'Torta de naranja con almendras'), '/carta/torta.webp')
  assert.notEqual(fotoCarta(localCafe, 'Torta de naranja'), fotoCarta(localCafe, 'Jugo de naranja XL'))
  assert.equal(fotoCarta(localCafe, 'Artículo sin identificar'), null)
})
test('Cada imagen de referencia es WebP y tiene crédito', () => {
  const html = readFileSync('public/fotos.html', 'utf8')
  const files = readdirSync('public/carta')
  assert.ok(files.length >= 100)
  for (const f of files) {
    assert.ok(html.includes('/carta/' + f))
    assert.equal(
      readFileSync('public/carta/' + f)
        .subarray(8, 12)
        .toString(),
      'WEBP',
    )
  }
})
