import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  slugify, validateGameInput, assertPublishable, isHttpsUrl, fileExtension, safeFilename, isValidR2Key,
} from '../src/lib/validate.js';

const base = { title: 'Meu Jogo', console_id: 'snes', license_type: 'homebrew' };

test('slugify remove acentos e símbolos', () => {
  assert.equal(slugify('Ação Épica: Parte 2!'), 'acao-epica-parte-2');
  assert.equal(slugify('   '), '');
});

test('validação de jogo: campos obrigatórios e tipos', () => {
  const g = validateGameInput({ ...base, year: '1994', category_id: '3' });
  assert.equal(g.year, 1994);
  assert.equal(g.category_id, 3);
  assert.equal(g.status, 'draft');
  assert.throws(() => validateGameInput({ ...base, title: '' }), /title/);
  assert.throws(() => validateGameInput({ ...base, license_type: 'pirata' }), /Licença/);
  assert.throws(() => validateGameInput({ ...base, year: 1800 }), /Ano/);
  assert.throws(() => validateGameInput({ ...base, rom_url: 'http://inseguro.com/a.sfc' }), /HTTPS/);
  assert.throws(() => validateGameInput({ ...base, status: 'x' }), /Status/);
  assert.throws(() => validateGameInput([]), /Corpo/);
});

test('edição parcial mantém só os campos enviados', () => {
  const g = validateGameInput({ status: 'published' }, true);
  assert.deepEqual(Object.keys(g), ['status']);
});

test('regras de publicação', () => {
  const snes = { name: 'Super Nintendo', support: 'supported' };
  const ps2 = { name: 'PlayStation 2', support: 'planned' };
  assert.throws(() => assertPublishable({ status: 'published', license_type: 'homebrew' }, snes), /ROM/);
  assert.throws(() => assertPublishable({ status: 'published', rom_key: 'k', license_type: 'homebrew' }, ps2), /suportado/);
  assert.doesNotThrow(() => assertPublishable({ status: 'published', rom_key: 'k', license_type: 'homebrew' }, snes));
  assert.doesNotThrow(() => assertPublishable({ status: 'draft' }, ps2));
});

test('helpers de arquivo e chaves R2', () => {
  assert.equal(isHttpsUrl('https://exemplo.com/a.sfc'), true);
  assert.equal(isHttpsUrl('javascript:alert(1)'), false);
  assert.equal(fileExtension('Jogo.SFC'), 'sfc');
  assert.equal(fileExtension('semext'), '');
  assert.equal(safeFilename('../../etc/pässwd"x'), '.._.._etc_passwd_x');
  const id = '123e4567-e89b-12d3-a456-426614174000';
  assert.equal(isValidR2Key(`roms/${id}/${id}.sfc`, 'roms/'), true);
  assert.equal(isValidR2Key(`roms/../${id}.sfc`, 'roms/'), false);
  assert.equal(isValidR2Key(`covers/${id}/${id}.png`, 'roms/'), false);
});
