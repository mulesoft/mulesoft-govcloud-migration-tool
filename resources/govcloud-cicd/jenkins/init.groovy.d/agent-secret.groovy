// Runs at every Jenkins start, after JCasC has created the node agent-trusted (casc/jenkins.yaml; B5 §4).
// Writes the node's inbound secret to the volume agent-secret, which only the agent-trusted container also mounts
// (read-only); it connects with -secret @/run/agent-secret/secret. Jenkins derives the secret from the node name and
// its own key, so the file is the same at every start. Never printed.
import java.nio.file.Files
import java.nio.file.Paths
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import jenkins.model.Jenkins

def computer = Jenkins.get().getComputer('agent-trusted')
if (computer == null) {
  println 'agent-secret: no node agent-trusted in casc/jenkins.yaml, nothing written'
  return
}
def dir = Paths.get('/var/jenkins_agent_secret')
def tmp = dir.resolve('secret.tmp')
Files.write(tmp, computer.jnlpMac.getBytes('UTF-8'))
Files.setPosixFilePermissions(tmp, PosixFilePermissions.fromString('rw-------'))
Files.move(tmp, dir.resolve('secret'), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
println 'agent-secret: wrote /var/jenkins_agent_secret/secret'
