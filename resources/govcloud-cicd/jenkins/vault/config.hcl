# Vault server for the sandbox (B5 §5): raft storage on the volume vault-data, no TLS (port bound to 127.0.0.1 and the
# compose network only). The image's entrypoint loads every file in /vault/config; this is the only one.
ui            = true
disable_mlock = true

storage "raft" {
  path    = "/vault/file"
  node_id = "vault-1"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

api_addr     = "http://vault:8200"
cluster_addr = "http://vault:8201"
