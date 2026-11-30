const fs = require('fs/promises');
const path = require('path');
const { AsyncLocalStorage } = require('node:async_hooks');

const DEFAULT_DATA = {
  users: [],
  passwordResetTokens: [],
  searchHistory: [],
  activities: [],
  meals: [],
  communityRecipes: [],
  recipeReviews: [],
  calendarPlans: [],
  exerciseSessions: [],
  wearableConnections: [],
  recommendationInteractions: [],
  userContentInteractions: [],
  evaluationMetrics: [],
  restaurants: [],
};

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fileSignature(stats) {
  return `${stats.mtimeMs}:${stats.size}`;
}

function timestampForFile() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

class DataStore {
  constructor(filePath, { compact = false } = {}) {
    const configuredPath = process.env.DATASTORE_PATH
      ? path.isAbsolute(process.env.DATASTORE_PATH)
        ? process.env.DATASTORE_PATH
        : path.resolve(process.cwd(), process.env.DATASTORE_PATH)
      : path.resolve(process.cwd(), 'runtime-data', 'store.json');

    this.filePath = filePath || configuredPath;
    this.compact = compact;
    this.initialized = false;
    this.writeQueue = Promise.resolve();
    this.transactionState = new AsyncLocalStorage();
    this.cache = {
      signature: null,
      raw: null,
      data: null,
    };
  }

  async init() {
    if (this.initialized) {
      return;
    }

    await fs.mkdir(path.dirname(this.filePath), { recursive: true });

    try {
      await fs.access(this.filePath);
    } catch (error) {
      await fs.writeFile(this.filePath, JSON.stringify(DEFAULT_DATA, null, 2), 'utf8');
    }

    this.initialized = true;
  }

  async readData(collections = null) {
    // Copy only requested collections; callers must never receive mutable cache state.
    const snapshot = data => deepClone(collections === null ? data :
      Object.fromEntries(collections.map(key => [key, data[key]])));
    const transaction = this.transactionState.getStore();
    if (transaction) return snapshot(transaction.data);
    await this.init();
    let stats;
    try {
      stats = await fs.stat(this.filePath);
    } catch (_error) {
      const fallbackData = deepClone(DEFAULT_DATA);
      await this.writeData(fallbackData);
      return snapshot(fallbackData);
    }

    const signature = fileSignature(stats);

    if (this.cache.signature === signature && this.cache.data) {
      return snapshot(this.cache.data);
    }

    const raw = await fs.readFile(this.filePath, 'utf8');

    try {
      const parsed = JSON.parse(raw);
      const data = {
        ...deepClone(DEFAULT_DATA),
        ...parsed,
      };
      this.cache = {
        signature,
        raw,
        data,
      };
      return snapshot(data);
    } catch (_error) {
      try {
        await fs.writeFile(`${this.filePath}.corrupt-${timestampForFile()}`, raw, 'utf8');
      } catch (_backupError) {
        // If backup fails, still restore a usable datastore.
      }
      const fallbackData = deepClone(DEFAULT_DATA);
      await this.writeData(fallbackData);
      return snapshot(fallbackData);
    }
  }

  async writeData(nextData) {
    await this.init();
    const serialized = JSON.stringify(nextData, null, this.compact ? 0 : 2);
    let current = '';
    let currentSignature = null;

    try {
      const stats = await fs.stat(this.filePath);
      currentSignature = fileSignature(stats);
      if (this.cache.signature === currentSignature && this.cache.raw === serialized) {
        return nextData;
      }
      current = this.cache.signature === currentSignature ? this.cache.raw : await fs.readFile(this.filePath, 'utf8');
    } catch (_error) {
      current = '';
    }

    if (current === serialized) {
      this.cache = {
        signature: currentSignature,
        raw: serialized,
        data: deepClone(nextData),
      };
      return nextData;
    }

    const temporaryPath = `${this.filePath}.tmp`;
    await fs.writeFile(temporaryPath, serialized, 'utf8');
    await fs.rename(temporaryPath, this.filePath);
    const stats = await fs.stat(this.filePath);
    this.cache = {
      signature: fileSignature(stats),
      raw: serialized,
      data: deepClone(nextData),
    };
    return nextData;
  }

  async updateData(mutator) {
    const transaction = this.transactionState.getStore();
    if (transaction) {
      const draft = deepClone(transaction.data);
      transaction.data = (await mutator(draft)) || draft;
      return transaction.data;
    }
    this.writeQueue = this.writeQueue.catch(() => null).then(async () => {
      const draft = await this.readData(); // readData already returns an isolated copy.
      const mutated = await mutator(draft);
      const finalData = mutated || draft;
      return this.writeData(finalData);
    });

    return this.writeQueue;
  }

  // Related user/history changes share one queued atomic rename, or none on failure.
  async transaction(work) {
    if (this.transactionState.getStore()) return work();
    this.writeQueue = this.writeQueue.catch(() => null).then(async () => {
      const context = { data: await this.readData() };
      const result = await this.transactionState.run(context, work);
      await this.writeData(context.data);
      return result;
    });
    return this.writeQueue;
  }
}

module.exports = new DataStore();
module.exports.DataStore = DataStore;
