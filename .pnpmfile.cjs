// typescript-eslint needs the compiler API removed from TypeScript 7.
module.exports = {
  hooks: {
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
