'use strict';

function openShelf(storage, key) {
  let snapshot;
  let ready = false;

  function readRaw() {
    try {
      const value = storage.getItem(key);
      return value == null ? null : value;
    } catch (err) {
      throw new Error('读取菜谱失败：存储不可用或访问被拒绝');
    }
  }

  function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  function load() {
    ready = false;
    const raw = readRaw();
    if (raw === null) {
      snapshot = null;
      ready = true;
      return null;
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      throw new Error('菜谱数据已损坏：无法解析存储内容');
    }
    if (!isPlainObject(data) || Object.keys(data).length === 0) {
      throw new Error('菜谱数据已损坏：内容必须是非空对象');
    }
    snapshot = raw;
    ready = true;
    return data;
  }

  function raw() {
    return readRaw();
  }

  function save(obj) {
    if (!ready) throw new Error('请先成功加载菜谱数据，再执行保存');
    if (!isPlainObject(obj)) throw new Error('保存失败：菜谱数据必须是普通对象');
    let next;
    try {
      next = JSON.stringify(obj);
    } catch (err) {
      throw new Error('保存失败：菜谱数据序列化出错');
    }
    if (typeof next !== 'string') throw new Error('保存失败：菜谱数据序列化出错');
    const current = readRaw();
    if (current !== snapshot) {
      throw new Error('保存冲突：菜谱数据已在其他页面被修改，请重新加载后再保存');
    }
    try {
      storage.setItem(key, next);
    } catch (err) {
      throw new Error('保存失败：存储空间可能已满或存储被禁用');
    }
    snapshot = next;
  }

  return { load, save, raw };
}

if (typeof module !== 'undefined' && module.exports) module.exports = openShelf;
if (typeof window !== 'undefined') window.openShelf = openShelf;
