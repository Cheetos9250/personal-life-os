import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTime, toBkkIso, isBkkDateTime } from '../src/core/dateResolver.js';

test('Thai time resolver returns real 24-hour times for common colloquial phrases',()=>{
 const valid=[
  ['บ่าย3โมง','15:00'],['บ่ายโมงครึ่ง','13:30'],
  ['5โมงเย็น','17:00'],['2ทุ่มครึ่ง','20:30'],
  ['ตี2ครึ่ง','02:30'],['7โมงเช้า','07:00'],
  ['เที่ยง','12:00'],['เที่ยงครึ่ง','12:30'],
  ['เที่ยงคืน','00:00'],['เที่ยงคืนครึ่ง','00:30'],
  ['09:45','09:45'],['23.30','23:30']
 ];
 for(const [phrase,expected] of valid){
  assert.equal(resolveTime(phrase),expected,phrase);
  assert.equal(isBkkDateTime(toBkkIso('2026-11-13',expected)),true,phrase);
 }
});

test('Thai time resolver fails closed on hours outside 00:00–23:59',()=>{
 for(const phrase of [
  '24:00','23:60','บ่าย12โมง','บ่าย13โมง','บ่าย0โมง',
  '12โมงเย็น','13โมงเย็น','6ทุ่ม','9ทุ่ม','ตี25',
  '24โมง','0โมง','0ทุ่ม'
 ]){
  const result=resolveTime(phrase);
  assert.equal(result,null,`${phrase} -> ${result}`);
 }
});

test('Thai time resolver never produces malformed Bangkok datetimes',()=>{
 for(const phrase of [
  'บ่าย3โมง','บ่าย7โมง','11โมงเย็น','5ทุ่ม','ตี5','เที่ยงคืนครึ่ง'
 ]){
  const t=resolveTime(phrase);
  assert.ok(t,phrase);
  assert.equal(isBkkDateTime(toBkkIso('2026-11-13',t)),true,phrase);
 }
});
