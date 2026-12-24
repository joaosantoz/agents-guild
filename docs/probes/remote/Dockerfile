FROM node:24-trixie-slim
RUN apt-get update -qq && apt-get install -y -qq openssh-server openssh-client procps python3 >/dev/null && mkdir -p /run/sshd && useradd -m -s /bin/bash vm && passwd -d vm
COPY hc /usr/local/bin/hc
RUN chmod 755 /usr/local/bin/hc && ssh-keygen -q -t ed25519 -N '' -f /root/.ssh/id_ed25519 && mkdir -p /home/vm/.ssh && cp /root/.ssh/id_ed25519.pub /home/vm/.ssh/authorized_keys && chown -R vm /home/vm/.ssh && chmod 700 /home/vm/.ssh && printf 'Host vm\n HostName 127.0.0.1\n User vm\n StrictHostKeyChecking no\n UserKnownHostsFile /dev/null\n LogLevel ERROR\n' > /root/.ssh/config
CMD ["/usr/sbin/sshd","-D"]
