/**
 * The sign-in a runtime's new processes on this machine start with, counted in generations (T-649). A switch to another
 * account waits for the sessions being opened to finish opening, holds back any new one until it is over, and moves
 * the generation on when the sign-in may have changed. A session knows the generation it was opened in: one opened in
 * an earlier generation is still on the account it was opened with, whatever the machine is signed in to now.
 */

export class LoginGate {
  #generation = 0;
  #opening = 0;
  /** Settles when the opens under way have finished. */
  #openingDone: (() => void)[] = [];
  /** Set while a switch is under way, and settled when it is over. */
  #switching: Promise<void> | undefined;

  /** The generation of the sign-in a session opened now would start with. */
  generation(): number {
    return this.#generation;
  }

  /** Opens a session while no switch is under way, and says the generation it was opened in. */
  async open<T>(work: () => Promise<T>): Promise<{ readonly value: T; readonly generation: number }> {
    while (this.#switching !== undefined) await this.#switching;
    this.#opening += 1;
    const generation = this.#generation;
    try {
      return { value: await work(), generation };
    } finally {
      this.#opening -= 1;
      if (this.#opening === 0) for (const done of this.#openingDone.splice(0)) done();
    }
  }

  /**
   * Runs a switch once every switch before it is over and the sessions being opened have opened; no session is opened
   * meanwhile. `moved` moves the generation on, and is called by the work once the sign-in may have changed, before
   * it tells anyone how the switch ended.
   */
  async switch<T>(work: (moved: () => void) => Promise<T>): Promise<T> {
    while (this.#switching !== undefined) await this.#switching;
    let over!: () => void;
    this.#switching = new Promise<void>((resolve) => {
      over = resolve;
    });
    try {
      if (this.#opening > 0) await new Promise<void>((resolve) => this.#openingDone.push(resolve));
      return await work(() => {
        this.#generation += 1;
      });
    } finally {
      this.#switching = undefined;
      over();
    }
  }
}
