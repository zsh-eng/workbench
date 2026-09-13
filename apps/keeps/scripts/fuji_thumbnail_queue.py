"""Offline snapshot of XApp thumbnail queue selection, not a scheduler.

No camera I/O, cache lookups, queue mutation, cancellation, or inner retry loop.
Items are (handle, index) pairs using the Java signed int representation.
The current handle is held constant; XApp reads its mutable state repeatedly.
"""


def thumbnail_result_action(result):
    """Classify the outer worker's returned SDK result, not transfer success.

    'continue' means no requeue in this branch; it does not mean a thumbnail
    was obtained. Exceptions and side effects of the read method are outside
    this model. Result values are SDK int32, not wire PTP response codes.
    """
    if type(result) is not int or not -(1 << 31) <= result < 1 << 31:
        raise ValueError('Expected an SDK int result')
    if result in (8193, 8194, 12289):
        return 'stop'
    if result == 4102:
        return 'requeue-main'
    return 'continue'


def choose_thumbnail(requests, prefetch, current_handle=-1):
    """Return (queue_name, position, item), or None for two empty queues."""
    def int32(value):
        if type(value) is not int or not -(1 << 31) <= value < 1 << 31:
            raise ValueError('Expected a Java int')

    int32(current_handle)
    requests, prefetch = list(requests), list(prefetch)
    for handle, index in requests + prefetch:
        int32(handle)
        int32(index)
    name, items = ('request', requests) if requests else ('prefetch', prefetch)
    if not items:
        return None
    best = 0
    for position in range(1, len(items)):
        left, right = items[best], items[position]
        if current_handle != -1 and left[0] == current_handle:
            comparison = -1
        elif current_handle != -1 and right[0] == current_handle:
            comparison = 1
        else:
            # DEX sub-int wraps. Do not silently model arbitrary Python ints.
            comparison = ((left[1] - right[1] + (1 << 31)) % (1 << 32)) - (1 << 31)
        if comparison > 0:
            best = position
    return name, best, items[best]
