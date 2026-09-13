"""Offline control-flow model of XApp CommRetry, not a retry recommendation."""


def model_retry(outcomes, max_attempts=5, delay_ms=100, busy_to_system=True):
    """Return (result, calls, scheduled_delay_ms) for an active coroutine.

    Each outcome is an SDK int result, or None for a callback exception
    before a result was assigned. No real sleeping, I/O, logging, or native
    retries occur. Cancellation and exceptions in logging are not modeled.
    Exhausted input is an invalid test fixture, not a successful operation.
    """
    if type(max_attempts) is not int or not 0 <= max_attempts <= 10000:
        raise ValueError("max_attempts outside bounded offline model")
    if type(delay_ms) is not int or delay_ms < 0:
        raise ValueError("delay must be nonnegative")
    if type(busy_to_system) is not bool:
        raise ValueError("busy_to_system must be Boolean")
    outcomes = iter(outcomes)
    result = 0
    waited = 0
    for attempt in range(max_attempts):
        try:
            outcome = next(outcomes)
        except StopIteration as error:
            raise ValueError("missing callback outcome") from error
        if outcome is not None:
            if type(outcome) is not int or not -(1 << 31) <= outcome < (1 << 31):
                raise ValueError("SDK result must fit int32")
            result = outcome
            if result == 0 or result in (8193, 8194, 12289, 4101):
                return result, attempt + 1, waited
            if busy_to_system and attempt == max_attempts - 1 and result == 4102:
                result = 12289
        # Exception path also reaches delay without assigning a new result.
        waited += delay_ms
    return result, max_attempts, waited
