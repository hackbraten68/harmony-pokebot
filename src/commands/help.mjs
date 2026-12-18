export default {
  name: 'help',
  description: 'Lists the available commands',
  async execute({ message, api, config, commands }) {
    const lines = [...commands.values()]
      .filter((command) => command.description)
      .map((command) => `${config.prefix}${command.name} - ${command.description}`)

    await api.reply(message, lines.length ? lines.join('\n') : 'No commands registered yet.')
  },
}
