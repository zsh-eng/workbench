---------------------------- MODULE PushAck ----------------------------
EXTENDS Naturals

\* One writer, one key, one outstanding request. The number of each edit
\* stands for its full outbox snapshot. Different stores can reuse numbers.
CONSTANT MaxEdits, MaxLosses, CheckIdentity, CheckSnapshot
VARIABLES store, latest, durable, pending, phase, source, sent, losses
vars == <<store, latest, durable, pending, phase, source, sent, losses>>

Init ==
  /\ store = 1 /\ latest = 0 /\ durable = 0 /\ pending = FALSE
  /\ phase = "idle" /\ source = 1 /\ sent = 0 /\ losses = 0

Edit ==
  /\ latest < MaxEdits
  /\ latest' = latest + 1 /\ pending' = TRUE
  /\ UNCHANGED <<store, durable, phase, source, sent, losses>>

Send ==
  /\ phase = "idle" /\ pending
  /\ phase' = "sent" /\ source' = store /\ sent' = latest
  /\ UNCHANGED <<store, latest, durable, pending, losses>>

Commit ==
  /\ phase = "sent" /\ phase' = "reply"
  /\ durable' = IF source = store THEN sent ELSE durable
  /\ UNCHANGED <<store, latest, pending, source, sent, losses>>

Receive ==
  /\ phase = "reply" /\ phase' = "idle"
  /\ pending' = (pending /\ ~((~CheckIdentity \/ source = store) /\
                   (~CheckSnapshot \/ sent = latest)))
  /\ UNCHANGED <<store, latest, durable, source, sent, losses>>

Lose ==
  /\ losses < MaxLosses /\ phase # "idle"
  /\ phase' = "idle" /\ losses' = losses + 1
  /\ UNCHANGED <<store, latest, durable, pending, source, sent>>

\* A fresh store can have the same key and the same snapshot. The old
\* store is still durable, but we now track only the replacement store.
Replace ==
  /\ store = 1 /\ store' = 2
  /\ latest' = 0 /\ durable' = 0 /\ pending' = FALSE
  /\ UNCHANGED <<phase, source, sent, losses>>

Next == Edit \/ Send \/ Commit \/ Receive \/ Lose \/ Replace
Spec == Init /\ [][Next]_vars /\ WF_vars(Send) /\ WF_vars(Commit) /\ WF_vars(Receive)

NoLostEdit == ~pending => latest = durable
EventuallyDrained == <>[](~pending)
========================================================================
