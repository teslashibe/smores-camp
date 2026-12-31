function create(run, changed, clock) {
    let pending;
    let timer;
    let delayed = false;
    let disposed = false;

    function clear() {
        if (timer != null) clock.cancel(timer);
        timer = undefined;
    }

    function start() {
        if (disposed) return;
        if (pending) return pending;
        delayed = false;
        pending = Promise.resolve().then(run).then(() => {
            delayed = false;
        }).catch(() => {
            delayed = true;
        }).finally(() => {
            pending = undefined;
            clear();
            if (!disposed) changed.Fire();
        });
        timer = clock.delay(15, () => {
            timer = undefined;
            delayed = true;
            if (!disposed) changed.Fire();
        });
        changed.Fire();
        return pending;
    }

    return {
        start,
        waiting: () => delayed && !!pending,
        state(value) {
            if (!delayed || (value.phase !== "out" && value.phase !== "loading")) return value;
            return { ...value, phase: "failed", reason: "restore_delayed" };
        },
        dispose() {
            disposed = true;
            clear();
        },
    };
}

module.exports = { create };
