// typescript-eslint needs the compiler API removed from TypeScript 7.
module.exports = {
  hooks: {
    /** @param {{ name: string, peerDependencies?: Record<string, string>, dependencies?: Record<string, string> }} pkg */
    readPackage(pkg) {
      if (
        (pkg.name === 'typescript-eslint' ||
          pkg.name.startsWith('@typescript-eslint/')) &&
        pkg.peerDependencies?.typescript
      ) {
        pkg.dependencies ??= {};
        pkg.dependencies.typescript = pkg.peerDependencies.typescript;
        delete pkg.peerDependencies.typescript;
      }
      return pkg;
    },
  },
};
