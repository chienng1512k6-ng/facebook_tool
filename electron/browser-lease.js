function browserLease() {
  let owner = null;
  return {
    acquire(name) {
      if (owner) return null;
      owner = name;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          owner = null;
        }
      };
    },
    get owner() {
      return owner;
    },
  };
}
module.exports = { browserLease };
