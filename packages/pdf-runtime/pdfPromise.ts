// PDF.js 6's legacy build includes the newer Map and Promise.try helpers,
// but still expects Promise.withResolvers in the page and both workers.
if (typeof Promise.withResolvers !== "function") {
  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value<T>(this: PromiseConstructor) {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new this<T>((accept, fail) => {
        resolve = accept;
        reject = fail;
      });
      return { promise, resolve, reject };
    },
  });
}
