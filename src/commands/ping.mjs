export default {
  name: 'ping',
  description: 'Answers with Pong!',
  async execute({ message, api }) {
    await api.reply(message, 'Pong!')
  },
}
