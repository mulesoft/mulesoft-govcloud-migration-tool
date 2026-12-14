// Plain Groovy run through the jobDsl step by cac/apply (stage Logins), after ci_jobs.groovy (B5 §3, §5). Input, both
// workspace files: vault-plan.json (`cac vault-plan`) and logins.json (written by `secrets.sh apply`, 0600, deleted
// by the stage). Into each ci/<tier> folder:
//   - vault-<bg>-<env>: username/password = role_id / secret_id of AppRole <bg>-<env>, for every login in logins.json
//     (a new env, a role that had none, or ROTATE_LOGINS). Values are never printed.
//   - removed: every vault-* credential whose env is not a <tier>-tier env of the plan any more (it left the CAC or
//     changed tier; secrets.sh apply deleted or kept its AppRole).
// An env of the plan that has no login in its folder afterwards is an error: its deploys could not log in. Run
// cac/apply with ROTATE_LOGINS=true (which issues every login again).
import com.cloudbees.hudson.plugins.folder.Folder
import com.cloudbees.hudson.plugins.folder.properties.FolderCredentialsProvider.FolderCredentialsProperty
import com.cloudbees.plugins.credentials.CredentialsScope
import com.cloudbees.plugins.credentials.domains.Domain
import com.cloudbees.plugins.credentials.domains.DomainCredentials
import com.cloudbees.plugins.credentials.impl.UsernamePasswordCredentialsImpl
import jenkins.model.Jenkins

def slurp = new groovy.json.JsonSlurper()
def plan = slurp.parseText(readFileFromWorkspace('vault-plan.json'))
def logins = slurp.parseText(readFileFromWorkspace('logins.json') ?: '[]')
def tiers = ['dev', 'uat', 'prod']

def store = { Folder folder ->
  def prop = folder.properties.get(FolderCredentialsProperty)
  if (!prop) { prop = new FolderCredentialsProperty(new DomainCredentials[0]); folder.addProperty(prop) }
  return prop.store
}

def missing = []
tiers.each { tier ->
  def folder = Jenkins.get().getItemByFullName("ci/${tier}", Folder)
  if (!folder) throw new IllegalStateException("folder ci/${tier} not found (casc/jobs.groovy or ci_jobs.groovy creates it)")
  def s = store(folder)
  def want = plan.envs.findAll { it.tier == tier }.collect { "vault-${it.name}".toString() } as Set
  logins.findAll { it.tier == tier }.each { l ->
    def id = "vault-${l.name}".toString()
    def c = new UsernamePasswordCredentialsImpl(CredentialsScope.GLOBAL, id,
      "Vault AppRole ${l.name}: role_id / secret_id. Reads govcloud/${l.name}/* only (written by cac/apply; B5 §5)", l.role_id, l.secret_id)
    def old = s.getCredentials(Domain.global()).find { it.id == id }
    old ? s.updateCredentials(Domain.global(), old, c) : s.addCredentials(Domain.global(), c)
    println "ci/${tier}/${id}: ${old ? 'replaced' : 'added'}"
  }
  s.getCredentials(Domain.global()).findAll { it.id.startsWith('vault-') && !(it.id in want) }.each {
    s.removeCredentials(Domain.global(), it)
    println "ci/${tier}/${it.id}: removed (not a ${tier}-tier env of the CAC any more)"
  }
  def have = s.getCredentials(Domain.global())*.id as Set
  missing += (want - have).collect { "ci/${tier}/${it}" }
  folder.save()
}
println "Vault logins: ${plan.envs.size() - missing.size()} of ${plan.envs.size()} env(s) in place, ${logins.size()} written"
if (missing) throw new IllegalStateException("no Vault login in Jenkins for ${missing.join(', ')}: run cac/apply with ROTATE_LOGINS=true")
