
class PromiseChain {
  constructor(){
      this.head = null;
      this.tail = null;

  }
  /** 
   * @param {() => Promise} func
   * @return {Promise}
   * */
  async addPromise(func, override = false) {
      let item = {next: null, prom: null, override: override};

      // Add item to chain
      if (this.head == null) {
          this.head = item;
          this.tail = item;
      } else {
        let node = this.head;
          while (node.next != null) {
              let nextNode = node.next;
              if (nextNode.override && nextNode.prom === null) {
                break;
              }
              node = nextNode;
          }
          node.next = item;
          this.tail = item;
      }

      // wait for previous promises in the chain
      let node = this.head;
      while (node !== null && node != item) {
          await node.prom;
          node = node.next;
      }

      let res = null;
      // If the node is not null, it means that the promise was not overridden
      if (node !== null) {
        // call the promise added.
        item.prom = func();
        res = await item.prom;

        // remove the item from the chain
        if (this.tail == item) {
            this.tail = null;
            this.head = null;
        } else {
            this.head = item.next;
        }
      }
     
      return res;
  }

  async wait(){
    let node = this.head;
    while (node != null) {
      await node.prom;
      node = node.next;
    }
  }
}

export { PromiseChain };