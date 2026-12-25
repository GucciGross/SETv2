# Worked example: both passes

## Original

> Great question! In this Kubernetes deployment, the container is automatically restarted by the kubelet after 3 consecutive liveness probe failures — a limit set by `failureThreshold`. However, it's important to note that if `initialDelaySeconds` is too short, the kubelet could potentially restart the container before the app finishes startup.
>
> That's the real takeaway.

## After Pass 1

> In this Kubernetes deployment, the container is automatically restarted by the kubelet after 3 consecutive liveness probe failures, a limit set by `failureThreshold`. If `initialDelaySeconds` is too short, the kubelet can restart the container before the app finishes startup.

Remove the greeting (§22), the dash (§8), the lead-in (§4, §12) and the empty closing line (§2). One qualifier is enough (§9). "Can" keeps the possibility in "could potentially".

The first sentence still hides the actor and puts the setting at the end of a long clause.

## After Pass 2

> In this Kubernetes deployment, the kubelet restarts the container after 3 liveness probe failures in a row. The `failureThreshold` field sets this limit.
>
> If `initialDelaySeconds` is too short, the kubelet can restart the container before the app finishes startup.

Name the actor (S6). Give the setting its own sentence (S1). Put the condition before the possible result (S3).

## Check both ways

The original and both rewrites refer to the same deployment. All three keep the kubelet, 3 consecutive failures, both field names and the possibility of an early restart. The text gives no timeout value and no guarantee of availability. Leave both out.

For background, see the [Kubernetes probe settings](https://kubernetes.io/docs/concepts/workloads/pods/probes/#configuration-fields).
