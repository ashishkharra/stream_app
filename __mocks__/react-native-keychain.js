const store = new Map();

module.exports = {
  ACCESSIBLE: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
  },
  STORAGE_TYPE: {
    AES_GCM: 'AES_GCM',
  },
  setGenericPassword: jest.fn(async (username, password, options = {}) => {
    const key = options.service || 'default';
    store.set(key, { username, password });
    return { service: key, storage: 'AES_GCM' };
  }),
  getGenericPassword: jest.fn(async (options = {}) => {
    const key = options.service || 'default';
    return store.get(key) || false;
  }),
  resetGenericPassword: jest.fn(async (options = {}) => {
    const key = options.service || 'default';
    store.delete(key);
    return true;
  }),
};
